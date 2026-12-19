import { useRef, useState } from 'react';
import Link from 'next/link';
import { useInfiniteQuery } from '@tanstack/react-query';
import { saleCodeFromId } from '@uconext/shared';

import { Choices, Pill, SearchField, sectionStyles as ui } from '../../components/section/section';
import { formatMoney } from '../../lib/format';
import { formatSaleQuantity } from '../../lib/format-stock-quantity';
import { barWidths, dashboardRangeLabel, type DashboardRange } from './dashboard-presentation';
import { loadProductSales, loadSalesByProduct, queryString, type ProductSalesFilters, type ProductSalesPage } from './insights-api';
import { reportBucketLabels } from './report-trends';
import { TrendChart } from './trend-chart';
import styles from './reports-workspace.module.css';

type Item = ProductSalesPage['items'][number];
type Measure = 'amount' | 'count' | 'quantity';
const measures = [{ value: 'amount', label: 'Importe' }, { value: 'count', label: 'Ventas' },
  { value: 'quantity', label: 'Cantidad vendida' }] as const;

function displayQuantity(quantity: string, unit: Item['unit']): string {
  const text = formatSaleQuantity(quantity.replace(/\.0+$/, ''));
  return unit === 'UNIT' ? `${text} ${quantity === '1' || quantity === '1.000' ? 'unidad' : 'unidades'}` : text;
}

export function useSalesByProduct(organizationId: string, filters: ProductSalesFilters | null, search = '') {
  return useInfiniteQuery({ queryKey: ['sales-by-product', organizationId, filters, search], initialPageParam: '',
    queryFn: ({ pageParam, signal }) => {
      if (!filters) throw new Error('Elegí un período para ver las ventas por producto.');
      return loadSalesByProduct(organizationId, { ...filters, cursor: pageParam, search }, signal);
    },
    getNextPageParam: page => page.nextCursor ?? undefined, retry: false, enabled: !!filters });
}

const shownBars = 10;

/** One row per product, longest first, so the best sellers are read at a glance. */
function ProductBars({ items, currency, period, partial }: { items: readonly Item[]; currency: string | undefined; period: string; partial: boolean }) {
  const [all, setAll] = useState(false);
  const widths = barWidths(items.map(item => item.amount));
  return <section className={`${ui.card} ${ui.padded}`} aria-labelledby="product-bars-heading">
    <div className={ui.cardHeader}><h2 id="product-bars-heading">Productos más vendidos</h2><p>{period}</p></div>
    <ul className={styles.productBars}>{items.slice(0, all ? undefined : shownBars).map((item, index) => <li key={item.itemId}>
      <span>{item.name}</span><small>{displayQuantity(item.quantity, item.unit)}</small><strong>{formatMoney(item.amount, currency)}</strong>
      <svg className={styles.productBar} viewBox="0 0 1000 8" preserveAspectRatio="none" aria-hidden="true" focusable="false"><rect width={widths[index]} height="8" /></svg>
    </li>)}</ul>
    {items.length > shownBars && <div><button type="button" className={ui.link} aria-expanded={all} onClick={() => setAll(!all)}>
      {all ? `Ver solo los ${shownBars} primeros` : `Ver ${items.length} productos`}</button></div>}
    {all && partial && <p className={ui.note}>Son los {items.length} de mayor importe. La lista de abajo permite cargar el resto.</p>}
  </section>;
}

export function ProductSalesReport({ organizationId, filters, range, timezone, now, branches }: {
  organizationId: string; filters: ProductSalesFilters; range: DashboardRange; timezone: string; now: Date;
  branches: readonly { id: string; name: string }[];
}) {
  const [selected, setSelected] = useState<Item | null>(null);
  const [measure, setMeasure] = useState<Measure>('quantity');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const returnFocus = useRef<HTMLButtonElement>(null);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const report = useSalesByProduct(organizationId, filters, search);
  // Searching narrows the list, not the chart of the period.
  const ranking = useSalesByProduct(organizationId, filters).data?.pages[0];
  const detail = useInfiniteQuery({ queryKey: ['product-sales-detail', organizationId, filters, selected?.itemId], initialPageParam: '',
    queryFn: ({ pageParam, signal }) => loadProductSales(organizationId, selected?.itemId ?? '', { ...filters, cursor: pageParam }, signal),
    getNextPageParam: page => page.nextCursor ?? undefined, enabled: !!selected, retry: false });
  const first = report.data?.pages[0];
  const products = report.data?.pages.flatMap(page => page.items) ?? [];
  const operations = detail.data?.pages.flatMap(page => page.items) ?? [];
  const chart = detail.data?.pages[0]?.points;
  const labels = reportBucketLabels(range, timezone, now);
  const points = new Map(chart?.map(point => [point.label, point]));
  const values = labels.map(label => {
    const point = points.get(label);
    return point?.[measure] ?? '0';
  });
  const chartTitle = `${measure === 'quantity' ? 'Cantidad vendida' : measure === 'amount' ? 'Importe' : 'Cantidad de ventas'} de ${selected?.name ?? ''}`;
  const dateFormat = new Intl.DateTimeFormat('es-AR', { timeZone: timezone,
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const openDetail = (item: Item, trigger: HTMLButtonElement) => {
    returnFocus.current = trigger;
    setSelected(item);
    setMeasure('quantity');
  };
  const closeDetail = () => {
    setSelected(null);
    returnFocus.current?.focus();
  };
  const stockLabel = first?.stockMode === 'historical' ? 'Stock al cierre' : 'Stock hasta el momento';
  return <>
    {!!ranking?.items.length && <ProductBars items={ranking.items} currency={ranking.currency} partial={!!ranking.nextCursor}
      period={dashboardRangeLabel(range)} />}
    {selected && <section className={`${ui.card} ${ui.padded}`} aria-labelledby="product-trend-heading">
      <div className={ui.cardHeader}><h2 id="product-trend-heading">{selected.name}</h2>
        <div className={styles.productChartActions}>
          <button type="button" className={ui.secondary} onClick={closeDetail}>Todos los productos</button>
          <Choices variant="segment" label="Medida del gráfico de productos" value={measure}
            options={measures} onChange={setMeasure} />
        </div>
      </div>
      {detail.isPending && <p role="status">Cargando evolución de {selected.name}…</p>}
      {chart && <TrendChart headingLevel={3} hideHeading title={chartTitle} labels={labels} values={values}
        {...(measure === 'amount' ? { currency: first?.currency ?? 'ARS' } : {})}
        fractional={measure === 'quantity' && selected.unit === 'FRACTIONAL'}
        display={values.map(value => measure === 'amount' ? formatMoney(value, first?.currency)
          : measure === 'quantity' ? displayQuantity(value, selected.unit) : value)} />}
    </section>}
    <section className={ui.tableCard} aria-labelledby="product-sales-heading">
      <div className={ui.cardHeader}><h2 id="product-sales-heading">Productos vendidos</h2></div>
      <form className={ui.toolbar} role="search" aria-label="Buscar en productos vendidos" onSubmit={event => {
        event.preventDefault();
        setSearch(searchInput.trim().slice(0, 128));
      }}>
        <SearchField id="sold-product-search" label="Buscar producto vendido" placeholder="Nombre del producto"
          value={searchInput} onChange={value => { setSearchInput(value); if (!value.trim()) setSearch(''); }} />
        <button type="submit" className={ui.secondary}>Buscar</button>
      </form>
      {!first && report.isPending && <p role="status" className={ui.note}>Cargando ventas por producto…</p>}
      {!first && report.error && <div className={ui.empty}><p role="alert">{report.error.message}</p>
        <button className={ui.secondary} type="button" onClick={() => void report.refetch()}>Reintentar ventas por producto</button>
      </div>}
      {products.length ? <table className={ui.table}>
        <caption>Productos vendidos en las ventas vigentes del período</caption>
        <thead><tr><th scope="col">Producto</th><th scope="col" className={ui.number}>Cantidad vendida</th>
          <th scope="col" className={ui.number}>Ventas</th><th scope="col" className={ui.number}>Importe</th>
          <th scope="col" className={ui.number}>{stockLabel}</th></tr></thead>
        <tbody>{products.map(item => <tr key={item.itemId}>
          <th scope="row"><button type="button" className={ui.link} aria-label={`Ver ventas de ${item.name}`}
            aria-expanded={selected?.itemId === item.itemId} onClick={event => {
              if (selected?.itemId === item.itemId) closeDetail();
              else { openDetail(item, event.currentTarget); requestAnimationFrame(() => detailHeading.current?.focus()); }
            }}>{item.name}</button></th>
          <td data-label="Cantidad vendida" className={ui.number}>{displayQuantity(item.quantity, item.unit)}</td>
          <td data-label="Ventas" className={ui.number}>{item.count}</td>
          <td data-label="Importe" className={ui.number}>{formatMoney(item.amount, first?.currency)}</td>
          <td data-label={stockLabel} className={ui.number}>
            {item.stock === null ? '—' : displayQuantity(item.stock, item.unit)}
            {item.stock?.startsWith('-') && <span className={styles.stockWarning}><Pill tone="warning">Revisar stock</Pill></span>}
          </td>
        </tr>)}</tbody>
      </table> : first && <div className={ui.empty}><p>Sin productos vendidos para los filtros elegidos.</p></div>}
      {report.hasNextPage && <div className={ui.footer}><button type="button" className={ui.link}
        disabled={report.isFetchingNextPage} onClick={() => void report.fetchNextPage()}>
        {report.isFetchingNextPage ? 'Cargando…' : 'Cargar más productos'}</button></div>}
      {report.isFetchNextPageError && <p role="alert" className={ui.note}>No pudimos cargar más productos. Volvé a intentarlo.</p>}
      {!!products.length && <div className={ui.footer}><p>El importe por producto corresponde a las líneas de venta antes del descuento general.</p></div>}
    </section>
    {selected && <section className={ui.tableCard} aria-labelledby="product-operations-heading">
      <div className={ui.cardHeader}>
        <h2 id="product-operations-heading" tabIndex={-1} ref={detailHeading}>Ventas de {selected.name}</h2>
        <button type="button" className={ui.secondary} onClick={closeDetail}>Cerrar detalle</button>
      </div>
      {detail.isPending && <div className={ui.empty}><p role="status">Cargando ventas…</p></div>}
      {detail.error && <div className={ui.empty}><p role="alert">{detail.error.message}</p>
        <button type="button" className={ui.secondary} onClick={() => void (detail.isFetchNextPageError
          ? detail.fetchNextPage() : detail.refetch())}>Reintentar detalle</button></div>}
      {detail.data && !operations.length && <div className={ui.empty}><p>Sin ventas vigentes de este producto.</p></div>}
      {!!operations.length && <table className={ui.table}>
        <caption>Ventas vigentes de {selected.name}</caption>
        <thead><tr><th scope="col">Fecha y hora</th>{branches.length > 1 && <th scope="col">Sucursal</th>}
          <th scope="col" className={ui.number}>Cantidad</th><th scope="col" className={ui.number}>Importe</th>
          <th scope="col">Comprobante</th></tr></thead>
        <tbody>{operations.map(sale => <tr key={sale.saleId}>
          <th scope="row"><time dateTime={sale.occurredAt}>{dateFormat.format(new Date(sale.occurredAt))}</time></th>
          {branches.length > 1 && <td data-label="Sucursal">{branches.find(branch => branch.id === sale.branchId)?.name ?? 'Sucursal'}</td>}
          <td data-label="Cantidad" className={ui.number}>{displayQuantity(sale.quantity, selected.unit)}</td>
          <td data-label="Importe" className={ui.number}>{formatMoney(sale.amount, first?.currency)}</td>
          <td data-label="Comprobante"><Link className={ui.link}
            href={`/workspace/sales${queryString({ sale: sale.saleId, branchId: sale.branchId })}`}
            aria-label={`Ver venta ${saleCodeFromId(sale.saleId)}`}>{saleCodeFromId(sale.saleId)}</Link></td>
        </tr>)}</tbody>
      </table>}
      {detail.hasNextPage && <div className={ui.footer}><button type="button" className={ui.link}
        disabled={detail.isFetchingNextPage} onClick={() => void detail.fetchNextPage()}>
        {detail.isFetchingNextPage ? 'Cargando…' : 'Cargar más ventas'}</button></div>}
    </section>}
  </>;
}
