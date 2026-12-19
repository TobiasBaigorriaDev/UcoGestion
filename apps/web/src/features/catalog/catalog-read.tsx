'use client';

import { useState, type ReactNode } from 'react';
import { z } from 'zod';
import { categoryIconSchema } from '@uconext/shared';

import { ErrorSummary } from '../../components/error-summary';
import { PageHeader, RowMenu, sectionStyles as ui } from '../../components/section/section';
import { ApiClient, ApiProblemError } from '../../lib/api/client';
import styles from '../identity/management.module.css';
import type { StockItem } from '../inventory/inventory-api';
import { CatalogBrowser, CatalogItemDetails, catalogColumns } from './catalog-browser';
import { CatalogProductStockActions, canChangeStock, type StockRole } from './catalog-product-stock-actions';
import catalogStyles from './catalog-read.module.css';
import { CatalogTabs } from './catalog-tabs';
import { CategoryIcon } from './components/category-icon';

const itemSchema = z.object({ id: z.string(), name: z.string(), type: z.enum(['PRODUCT', 'SERVICE']), status: z.enum(['ACTIVE', 'INACTIVE']), trackInventory: z.boolean(), baseUnit: z.enum(['UNIT', 'FRACTIONAL']), price: z.string().nullable(), priceVersion: z.number().int(), sku: z.string().nullable(), barcode: z.string().nullable(), categoryId: z.string().nullable().optional() });
const catalogSchema = z.object({ items: z.array(itemSchema), categories: z.array(z.object({ id: z.string(), name: z.string(), icon: categoryIconSchema.optional() })) });
export type CatalogReadData = z.infer<typeof catalogSchema>;
const client = new ApiClient();

export async function loadCatalog(organizationId: string, branchId?: string): Promise<CatalogReadData> {
  const path = branchId ? `/catalog/items?mode=HISTORICAL&branchId=${encodeURIComponent(branchId)}` : '/catalog/items';
  const result = await client.request(path, { method: 'GET', organizationId, parse: (value) => catalogSchema.parse(value) });
  if (!result) throw new Error('Empty response');
  return result;
}

export function CatalogReadView({ role, data, branchId, branchName, stocks, stockFailed = false, organizationId, onReload, loadHistory }: {
  organizationId?: string;
  onReload?: () => void;
  role: StockRole;
  data: CatalogReadData;
  branchId?: string | null;
  branchName?: string | undefined;
  stocks?: readonly StockItem[] | undefined;
  stockFailed?: boolean;
  loadHistory: (branchId: string) => Promise<CatalogReadData>;
}) {
  const [historical, setHistorical] = useState<CatalogReadData | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiProblemError | null>(null);
  const { items, categories } = historical ?? data;
  async function showHistorical() {
    if (!branchId) return;
    setBusy(true); setError(null);
    try { setHistorical(await loadHistory(branchId)); }
    catch (cause) { setError(cause instanceof ApiProblemError ? cause : new ApiProblemError({ status: 0, code: 'CATALOG_LOAD_FAILED', message: 'No pudimos cargar los ítems inactivos. Intentá nuevamente.' })); }
    finally { setBusy(false); }
  }
  return <section className={ui.page} aria-labelledby="catalog-heading">
    <PageHeader id="catalog-heading" title="Inventario" subtitle="Consultá tus productos, precios y existencias." />
    <CatalogTabs />
    {role === 'OWNER' || role === 'ADMIN' ? <nav className={catalogStyles.managementActions} aria-label="Administración del catálogo">
      <a className="uco-button uco-button--primary" href="/workspace/catalog/items">Administrar ítems</a>
      <a className="uco-button uco-button--secondary" href="/workspace/catalog/categories">Administrar categorías de catálogo</a>
    </nav> : null}
    <ErrorSummary error={error} />
    {historical ? <p role="status" className={ui.status}>Contexto histórico de la sucursal seleccionada. Los ítems inactivos no están disponibles para venta.</p> : null}
    <CatalogBrowser label="Productos y servicios" items={items} categories={categories} branchName={branchName} stocks={stocks} stockFailed={stockFailed}
      emptyText="No hay ítems para mostrar." renderRow={(item, cells) => <CatalogReadRow key={item.id} item={item} cells={cells} role={role}
        categoryName={categories.find(category => category.id === item.categoryId)?.name ?? (item.categoryId ? 'No disponible' : 'Sin categoría')}
        stock={stockFailed ? undefined : stocks?.find(stock => stock.itemId === item.id)} organizationId={organizationId} onReload={onReload} />}>
      {role === 'EMPLOYEE' && branchId ? <div className={catalogStyles.history}><button type="button" className={ui.secondary} disabled={busy}
        onClick={() => void (historical ? setHistorical(null) : showHistorical())}>{historical ? 'Volver a ítems activos' : busy ? 'Cargando…' : 'Ver ítems inactivos de esta sucursal'}</button></div> : null}
    </CatalogBrowser>
    <section className={`${ui.card} ${ui.padded}`} aria-label="Categorías"><h2>Categorías</h2>{data.categories.length
      ? <ul className={catalogStyles.categories}>{data.categories.map(category => <li key={category.id}><CategoryIcon icon={category.icon} />{category.name}</li>)}</ul>
      : <p className={ui.note}>No hay categorías activas.</p>}</section>
  </section>;
}

function CatalogReadRow({ item, cells, role, categoryName, stock, organizationId, onReload }: {
  item: CatalogReadData['items'][number]; cells: ReactNode; role: StockRole; categoryName: string; stock: StockItem | undefined;
  organizationId: string | undefined; onReload: (() => void) | undefined;
}) {
  const [mode, setMode] = useState<'closed' | 'detail' | 'stock'>('closed');
  return <>
    <tr data-muted={item.status === 'INACTIVE'}>{cells}<td className={ui.actions}><div><RowMenu label={`Más acciones de ${item.name}`}>
      <button type="button" onClick={() => setMode('detail')}>Ver ficha</button>
      {organizationId && onReload && canChangeStock(role, item, stock) ? <button type="button" onClick={() => setMode('stock')}>Cambiar stock</button> : null}
    </RowMenu></div></td></tr>
    {mode !== 'closed' ? <tr className={ui.expanded}><td colSpan={catalogColumns}><div className={styles.page}>
      {mode === 'detail' ? <CatalogItemDetails item={item} categoryName={categoryName} stock={stock} /> : null}
      {mode === 'stock' && organizationId && onReload && stock ? <CatalogProductStockActions organizationId={organizationId} role={role} stock={stock} onReload={onReload} /> : null}
      <button type="button" className={ui.secondary} aria-label={`Cerrar ${item.name}`} onClick={() => setMode('closed')}>Cerrar</button>
    </div></td></tr> : null}
  </>;
}
