'use client';

import { useId, useState, type ReactNode } from 'react';

import { NavIcon } from '../../components/nav-icons';
import { FilterSelect, Metrics, Pill, SearchField, sectionStyles as ui, type Tone } from '../../components/section/section';
import { formatMoney } from '../../lib/format';
import { formatStockQuantity } from '../../lib/format-stock-quantity';
import type { StockItem } from '../inventory/inventory-api';
import { CatalogGrouping, CatalogProductList } from './components/catalog-product-list';
import { filterCatalogItems } from './components/catalog-search';
import { CatalogSort, sortCatalogItems, type CatalogOrder } from './components/catalog-sort';
import styles from './catalog-browser.module.css';

export type CatalogEntry = { id: string; name: string; type: 'PRODUCT' | 'SERVICE'; status: 'ACTIVE' | 'INACTIVE'; trackInventory: boolean;
  baseUnit: 'UNIT' | 'FRACTIONAL'; price: string | null; sku: string | null; barcode: string | null; categoryId?: string | null | undefined };
type Category = { id: string; name: string; icon?: string | null | undefined };
type StockContext = { branchName?: string | undefined; stocks?: readonly StockItem[] | undefined; failed?: boolean };
export type StockState = { kind: 'available' | 'low' | 'out' | 'untracked' | 'unknown'; label: string; tone: Tone; quantity?: string; note?: string };

/** What the shop needs to know about one item's stock, in words. Missing data is never shown as zero. */
export function catalogStockState(item: Pick<CatalogEntry, 'id' | 'type' | 'status' | 'trackInventory'>, { branchName, stocks, failed = false }: StockContext): StockState {
  if (item.status === 'INACTIVE') return { kind: 'untracked', label: 'Inactivo', tone: 'neutral' };
  if (item.type === 'SERVICE') return { kind: 'untracked', label: 'Servicio', tone: 'neutral' };
  if (!item.trackInventory) return { kind: 'untracked', label: 'No controla stock', tone: 'neutral' };
  if (!branchName) return { kind: 'unknown', label: 'Elegí una sucursal', tone: 'neutral' };
  if (failed) return { kind: 'unknown', label: 'Sin datos', tone: 'neutral' };
  if (!stocks) return { kind: 'unknown', label: 'Consultando…', tone: 'neutral' };
  const stock = stocks.find(entry => entry.itemId === item.id);
  if (!stock) return { kind: 'unknown', label: 'No disponible', tone: 'neutral' };
  const quantity = `${formatStockQuantity(stock.quantity)} ${stock.baseUnit === 'UNIT' ? 'u.' : '(venta suelta)'}`;
  if (stock.quantity.startsWith('-')) return { kind: 'out', label: 'Revisar stock', tone: 'danger', quantity, note: 'Se vendió más de lo registrado' };
  if (/^0+(?:\.0+)?$/.test(stock.quantity)) return { kind: 'out', label: 'Sin stock', tone: 'danger', quantity };
  return stock.lowStock ? { kind: 'low', label: 'Stock bajo', tone: 'warning', quantity } : { kind: 'available', label: 'Disponible', tone: 'success', quantity };
}

export const catalogColumns = 5;
const noFilters = { query: '', category: '', state: '', status: '' };

/** Summary, search, filters and table shared by the managed catalog and the read-only one. */
export function CatalogBrowser<T extends CatalogEntry>({ label, items, categories, branchName, stocks, stockFailed = false, emptyText, renderRow, children }: {
  label: string; items: readonly T[]; categories: readonly Category[]; branchName?: string | undefined;
  stocks?: readonly StockItem[] | undefined; stockFailed?: boolean; emptyText: string;
  renderRow: (item: T, cells: ReactNode) => ReactNode; children?: ReactNode;
}) {
  const id = useId();
  const [filters, setFilters] = useState(noFilters);
  const [order, setOrder] = useState<CatalogOrder>('name-asc');
  const [grouped, setGrouped] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const change = (patch: Partial<typeof noFilters>) => setFilters({ ...filters, ...patch });

  const context = { branchName, stocks, failed: stockFailed };
  const states = new Map(items.map(item => [item.id, catalogStockState(item, context)]));
  const tracked = items.filter(item => item.status === 'ACTIVE' && item.type === 'PRODUCT' && item.trackInventory);
  const stockKnown = !!branchName && !!stocks && !stockFailed;
  const count = (kind: StockState['kind']) => stockKnown ? tracked.filter(item => states.get(item.id)?.kind === kind).length : '—';
  const names = new Map(categories.map(category => [category.id, category.name]));
  const categoryName = (item: T) => item.categoryId ? names.get(item.categoryId) ?? 'Categoría no disponible' : 'Sin categoría';
  const categoryOptions = [...new Map(items.map(item => [item.categoryId || 'none', categoryName(item)]))]
    .map(([value, name]) => ({ value, label: name })).sort((left, right) => left.label.localeCompare(right.label, 'es'));

  const matching = filterCatalogItems([...items], filters.query).filter(item => (!filters.category || (item.categoryId || 'none') === filters.category)
    && (!filters.state || states.get(item.id)?.kind === filters.state) && (!filters.status || item.status === filters.status));
  const visible = sortCatalogItems(matching, order, stockKnown ? stocks : undefined);
  const filtered = Object.values(filters).some(Boolean);
  const notice = !tracked.length || stockKnown ? null : !branchName ? 'Seleccioná una sucursal para ver stock.'
    : stockFailed ? `No pudimos cargar el stock de ${branchName}.` : `Consultando stock de ${branchName}…`;

  const cells = (item: T) => { const state = states.get(item.id) ?? catalogStockState(item, context); return <>
    <th scope="row"><strong>{item.name}</strong><span className={ui.sub}>{categoryName(item)}{item.sku ? ` · SKU ${item.sku}` : ''}</span></th>
    <td data-label="Precio" className={`${ui.number} ${ui.strong}`}>{item.price === null ? 'Sin precio' : formatMoney(item.price)}</td>
    <td data-label="Stock" className={ui.number}>{state.quantity ?? '—'}</td>
    <td data-label="Estado"><span><Pill tone={state.tone}>{state.label}</Pill>{state.note ? <span className={ui.sub}>{state.note}</span> : null}</span></td>
  </>; };
  const table = (rows: readonly T[]) => <table className={ui.table}>
    <caption>{label}{branchName ? ` · stock de ${branchName}` : ''}</caption>
    <thead><tr><th scope="col">Producto</th><th scope="col" className={ui.number}>Precio</th><th scope="col" className={ui.number}>Stock</th>
      <th scope="col">Estado</th><th scope="col"><span className={ui.hidden}>Acciones</span></th></tr></thead>
    <tbody>{rows.map(item => renderRow(item, cells(item)))}</tbody>
  </table>;

  return <>
    <Metrics label="Resumen del inventario" items={[
      { label: 'Productos', value: items.filter(item => item.status === 'ACTIVE' && item.type === 'PRODUCT').length },
      { label: 'Stock bajo', value: count('low'), tone: 'warning' }, { label: 'Sin stock', value: count('out'), tone: 'danger' }]} />
    <section className={ui.tableCard} aria-label={label}>
      <div className={ui.toolbar}>
        <SearchField id={`${id}-search`} label="Buscar producto" placeholder="Buscar producto, SKU o código…" value={filters.query} onChange={query => change({ query })} />
        <span className={ui.spacer} />
        <FilterSelect id={`${id}-category`} label="Filtrar por categoría" value={filters.category} onChange={category => change({ category })}
          options={[{ value: '', label: 'Todas las categorías' }, ...categoryOptions]} />
        <button type="button" className={ui.secondary} aria-expanded={showFilters} aria-controls={`${id}-filters`} onClick={() => setShowFilters(!showFilters)}>
          <NavIcon name="sliders" className={ui.buttonIcon} />Filtros{filters.state || filters.status ? ' (activos)' : ''}</button>
      </div>
      {showFilters ? <div id={`${id}-filters`} className={ui.filters}>
        <div className={ui.field}><CatalogSort value={order} onChange={setOrder} /></div>
        <div className={ui.field}><label htmlFor={`${id}-state`}>Estado del stock</label>
          <select id={`${id}-state`} value={filters.state} onChange={event => change({ state: event.target.value })}>
            <option value="">Todos</option><option value="available">Disponible</option><option value="low">Stock bajo</option>
            <option value="out">Sin stock</option><option value="untracked">No controla stock</option></select></div>
        {items.some(item => item.status === 'INACTIVE') ? <div className={ui.field}><label htmlFor={`${id}-status`}>Activos e inactivos</label>
          <select id={`${id}-status`} value={filters.status} onChange={event => change({ status: event.target.value })}>
            <option value="">Todos</option><option value="ACTIVE">Solo activos</option><option value="INACTIVE">Solo inactivos</option></select></div> : null}
        <CatalogGrouping checked={grouped} onChange={setGrouped} />
      </div> : null}
      {children}
      {notice ? <p className={`${ui.note} ${styles.notice}`}>{notice}</p> : null}
      {!visible.length ? <div className={ui.empty}><p>{!items.length ? emptyText
        : filters.query.trim() ? 'No encontramos ítems con esa búsqueda. Probá con otro nombre, SKU o código de barras.' : 'No hay ítems con estos filtros.'}</p></div>
        : grouped ? <div className={styles.groups}><CatalogProductList items={visible} categories={categories} renderItems={table} /></div> : table(visible)}
      <div className={ui.footer}><p role="status" aria-atomic="true">{filtered ? `${visible.length} de ${items.length} ítems` : `${items.length} ${items.length === 1 ? 'ítem' : 'ítems'}`}</p>
        <button type="button" className={ui.link} disabled={!filtered} onClick={() => {
          setFilters(noFilters); document.getElementById(`${id}-search`)?.focus(); }}>Limpiar filtros</button></div>
    </section>
  </>;
}

/** Everything the row does not show, for people who consult without editing. */
export function CatalogItemDetails({ item, categoryName, stock }: { item: CatalogEntry; categoryName: string; stock?: StockItem | undefined }) {
  return <dl className={ui.definition}>
    <div><dt>Tipo</dt><dd>{item.type === 'PRODUCT' ? 'Producto' : 'Servicio'}</dd></div>
    <div><dt>Categoría</dt><dd>{categoryName}</dd></div>
    <div><dt>Unidad</dt><dd>{item.baseUnit === 'UNIT' ? 'Unidad' : 'Fraccionable'}</dd></div>
    <div><dt>Inventario</dt><dd>{item.trackInventory ? 'Controla stock' : 'No controla stock'}</dd></div>
    <div><dt>SKU</dt><dd>{item.sku ?? '—'}</dd></div>
    <div><dt>Código de barras</dt><dd>{item.barcode ?? '—'}</dd></div>
    {stock?.threshold ? <div><dt>Mínimo de stock</dt><dd>{formatStockQuantity(stock.threshold)}</dd></div> : null}
    {item.status === 'INACTIVE' ? <div><dt>Estado</dt><dd>Inactivo · solo consulta</dd></div> : null}
  </dl>;
}
