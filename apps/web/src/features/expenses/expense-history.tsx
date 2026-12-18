'use client';

import { useContext, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { sumMoney } from '@uconext/shared';

import { OrganizationTime, OrganizationTimezone } from '../../components/organization-time';
import { DonutChart } from '../../components/section/donut-chart';
import { FilterSelect, Pill, SearchField, sectionStyles as ui, type Tone } from '../../components/section/section';
import { formatMoney, paymentMethodLabel } from '../../lib/format';
import { dashboardPeriodRange, type DashboardPreset } from '../insights/dashboard-presentation';
import type { ReportFilters, ReportPage } from '../insights/insights-api';
import { loadReportChartRows, openRangeFilters } from '../insights/report-trends';
import styles from './expense-history.module.css';

export type ExpenseHistoryLoader = (organizationId: string, filters: ReportFilters) => Promise<ReportPage>;
type Row = { id: string; concept: string; categoryId: string; categoryName: string; amount: string; method: string;
  currencyCode: string; status: string; occurredAt: string };
type Dates = { from: string; to: string };
type Period = DashboardPreset | 'all' | 'custom';

const PAGE = 25;
// Same order as the ring, so a category keeps its colour between the chart and the table.
const categoryTones: readonly Tone[] = ['success', 'violet', 'warning', 'blue'];
const periods = [{ value: 'all', label: 'Todo el historial' }, { value: 'day', label: 'Hoy' }, { value: 'week', label: 'Esta semana' },
  { value: 'month', label: 'Este mes' }, { value: 'custom', label: 'Personalizado' }] as const;
const noFilters = { query: '', category: '', method: '', status: '' };
const normalize = (text: string) => text.trim().toLocaleLowerCase('es').normalize('NFD').replace(/\p{M}/gu, '');

function rowsOf(items: ReportPage['items']): Row[] {
  return items.map(item => ({ id: item.id, concept: String(item.concept ?? ''), categoryId: String(item.categoryId ?? ''),
    categoryName: String(item.categoryName ?? 'Sin categoría'), amount: String(item.amount ?? '0.00'), method: String(item.method ?? ''),
    currencyCode: String(item.currencyCode ?? 'ARS'), status: String(item.status ?? ''), occurredAt: String(item.occurredAt ?? '') }));
}

function distinct(entries: readonly (readonly [string, string])[]): { value: string; label: string }[] {
  return [...new Map(entries)].map(([value, label]) => ({ value, label })).sort((left, right) => left.label.localeCompare(right.label, 'es'));
}

/** Branch expenses for owners and admins, read in full for the period from the authorized expenses report. */
export function ExpenseHistory({ organizationId, branchId, load, onOpen, refresh, children }: {
  organizationId: string; branchId: string; load: ExpenseHistoryLoader; onOpen: (id: string) => void; refresh: number; children?: ReactNode;
}) {
  const timezone = useContext(OrganizationTimezone);
  const [period, setPeriod] = useState<Period>('all');
  const [draft, setDraft] = useState<Dates>({ from: '', to: '' });
  const [dates, setDates] = useState<Dates>(draft);
  const [filters, setFilters] = useState(noFilters);
  const [shown, setShown] = useState(PAGE);
  const [rows, setRows] = useState<Row[]>([]);
  const [failure, setFailure] = useState('');
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setState('loading');
    loadReportChartRows((organization, _dataset, query) => load(organization, query), organizationId, 'expenses',
      { branchId, limit: '100', ...openRangeFilters(dates) }, controller.signal).then(items => {
      setRows(rowsOf(items)); setState('ready');
    }).catch((cause: unknown) => {
      if (controller.signal.aborted) return;
      setFailure(cause instanceof Error && cause.message.startsWith('El período') ? cause.message : 'No pudimos cargar el historial.');
      setRows([]); setState('failed');
    });
    return () => controller.abort();
  }, [organizationId, branchId, dates, load, refresh, attempt]);

  const change = (patch: Partial<typeof noFilters>) => { setFilters({ ...filters, ...patch }); setShown(PAGE); };
  function choosePeriod(next: Period) {
    setPeriod(next);
    if (next === 'custom') return;
    const range = next === 'all' ? null : dashboardPeriodRange(next, timezone, new Date());
    const value = { from: range?.from ?? '', to: range?.through ?? '' };
    setDraft(value); setDates(value); change({ category: '', method: '' });
  }
  const invalidDates = !!draft.from && !!draft.to && draft.from > draft.to;
  function applyDates(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!invalidDates) { setDates(draft); change({ category: '', method: '' }); }
  }

  const current = rows.filter(row => row.status !== 'CANCELLED');
  const currency = rows[0]?.currencyCode ?? 'ARS';
  const byCategory = new Map<string, { id: string; label: string; amounts: string[] }>();
  for (const row of current) {
    const category = byCategory.get(row.categoryId) ?? { id: row.categoryId || 'none', label: row.categoryName, amounts: [] };
    category.amounts.push(row.amount); byCategory.set(row.categoryId, category);
  }
  const slices = [...byCategory.values()].map(({ id, label, amounts }) => ({ id, label, amount: sumMoney(amounts) }))
    .sort((left, right) => BigInt(left.amount.replace('.', '')) < BigInt(right.amount.replace('.', '')) ? 1 : -1);
  const tone = (row: Row): Tone => categoryTones[slices.findIndex(slice => slice.id === (row.categoryId || 'none'))] ?? 'neutral';
  const needle = normalize(filters.query);
  const matches = rows.filter(row => normalize(row.concept).includes(needle) && (!filters.category || row.categoryId === filters.category)
    && (!filters.method || row.method === filters.method) && (!filters.status || row.status === filters.status));
  const filtered = Object.values(filters).some(Boolean);

  return <>
    <section className={`${ui.card} ${styles.summary}`} aria-label="Resumen de gastos">
      <div>
        <p className={styles.totalLabel}>Total de gastos vigentes</p>
        <p className={styles.total}>{state === 'ready' ? formatMoney(sumMoney(current.map(row => row.amount)), currency) : '—'}</p>
        <p className={ui.note}>{state === 'ready' ? `${current.length} ${current.length === 1 ? 'gasto vigente' : 'gastos vigentes'}`
          : state === 'loading' ? 'Calculando…' : 'Sin datos'}</p>
      </div>
      {slices.length ? <DonutChart compact label="Gastos por categoría" slices={slices} currency={currency} /> : null}
    </section>
    {children}
    <section className={ui.tableCard} aria-label="Historial de gastos" aria-busy={state === 'loading'}>
      <div className={ui.cardHeader}><h2>Historial de gastos</h2>
        <FilterSelect id="expense-history-period" label="Período" value={period} options={periods}
          onChange={value => choosePeriod(periods.find(option => option.value === value)?.value ?? 'all')} /></div>
      {period === 'custom' ? <form className={`${ui.filters} ${styles.dates}`} onSubmit={applyDates}>
        <div className={ui.field}><label htmlFor="expense-history-from">Desde</label><input id="expense-history-from" type="date" value={draft.from}
          onChange={event => setDraft({ ...draft, from: event.target.value })} /></div>
        <div className={ui.field}><label htmlFor="expense-history-to">Hasta</label><input id="expense-history-to" type="date" value={draft.to}
          aria-invalid={invalidDates} onChange={event => setDraft({ ...draft, to: event.target.value })} /></div>
        <button type="submit" className={ui.secondary} disabled={invalidDates}>Aplicar fechas</button>
        {invalidDates ? <p role="alert" className={ui.note}>Hasta debe ser igual o posterior a Desde.</p> : null}
      </form> : null}
      <div className={`${ui.toolbar} ${styles.toolbar}`}>
        <SearchField id="expense-history-search" label="Buscar gastos" placeholder="Buscar por concepto" value={filters.query}
          onChange={query => change({ query })} />
        <FilterSelect id="expense-history-category" label="Categoría del gasto" value={filters.category} onChange={category => change({ category })}
          options={[{ value: '', label: 'Todas las categorías' }, ...distinct(rows.map(row => [row.categoryId, row.categoryName]))]} />
        <FilterSelect id="expense-history-method" label="Medio del gasto" value={filters.method} onChange={method => change({ method })}
          options={[{ value: '', label: 'Todos los medios' }, ...distinct(rows.map(row => [row.method, paymentMethodLabel(row.method)]))]} />
        <FilterSelect id="expense-history-status" label="Estado del gasto" value={filters.status} onChange={status => change({ status })}
          options={[{ value: '', label: 'Todos los estados' }, { value: 'CONFIRMED', label: 'Vigentes' }, { value: 'CANCELLED', label: 'Anulados' }]} />
      </div>
      {state === 'failed' ? <div className={ui.empty}><p role="alert">{failure}</p>
        <button type="button" className={ui.secondary} onClick={() => setAttempt(attempt + 1)}>Reintentar</button></div> : null}
      {state === 'loading' && !rows.length ? <div className={ui.empty}><p role="status">Cargando gastos…</p></div> : null}
      {state === 'ready' && !matches.length ? <div className={ui.empty}><p>{rows.length ? 'No hay gastos con estos filtros.' : 'No hay gastos en este período.'}</p></div> : null}
      {matches.length ? <table className={ui.table}>
        <caption>Gastos del período</caption>
        <thead><tr><th scope="col">Concepto</th><th scope="col">Categoría</th><th scope="col">Fecha</th><th scope="col">Medio de pago</th>
          <th scope="col" className={ui.number}>Importe</th></tr></thead>
        <tbody>{matches.slice(0, shown).map(row => <tr key={row.id} data-muted={row.status === 'CANCELLED'}>
          <th scope="row"><button type="button" className={ui.link} aria-label={`Ver gasto ${row.concept}`} onClick={() => onOpen(row.id)}>{row.concept}</button>
            {row.status === 'CANCELLED' ? <> <Pill tone="danger">Anulado</Pill></> : null}</th>
          <td data-label="Categoría"><Pill tone={tone(row)}>{row.categoryName}</Pill></td>
          <td data-label="Fecha">{row.occurredAt ? <OrganizationTime value={row.occurredAt} dateOnly /> : '—'}</td>
          <td data-label="Medio de pago">{paymentMethodLabel(row.method)}</td>
          <td data-label="Importe" className={`${ui.number} ${ui.strong}`}>{formatMoney(row.amount, row.currencyCode)}</td>
        </tr>)}</tbody>
      </table> : null}
      <div className={ui.footer}><p>{matches.length} {matches.length === 1 ? 'resultado' : 'resultados'}</p><div>
        {matches.length > shown ? <button type="button" className={ui.link} onClick={() => setShown(shown + PAGE)}>Ver más gastos</button> : null}
        <button type="button" className={ui.link} disabled={!filtered} onClick={() => { setFilters(noFilters); setShown(PAGE); }}>Limpiar filtros</button>
      </div></div>
    </section>
  </>;
}
