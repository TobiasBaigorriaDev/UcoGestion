'use client';

import { useState, type ReactNode } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Money } from '@uconext/shared';

import { ErrorSummary } from '../../components/error-summary';
import { ApiClient, ApiProblemError } from '../../lib/api/client';
import { SimilarNameWarning } from './components/similar-name-warning';
import type { ManagedCategory } from './catalog-category-management';
import { NavIcon } from '../../components/nav-icons';
import { CreateButton, PageHeader, RowMenu, sectionStyles as ui } from '../../components/section/section';
import { CatalogBrowser, CatalogItemDetails, catalogColumns } from './catalog-browser';
import { CatalogProductStockActions, canChangeStock } from './catalog-product-stock-actions';
import { CatalogTabs } from './catalog-tabs';
import type { StockItem } from '../inventory/inventory-api';
import styles from '../identity/management.module.css';
import catalogStyles from './catalog-item-management.module.css';
import { EntityAction } from '../../components/entity-action';

const itemSchema = z.object({
  id: z.string(),
  name: z.string(),
  type: z.enum(['PRODUCT', 'SERVICE']),
  status: z.enum(['ACTIVE', 'INACTIVE']),
  trackInventory: z.boolean(),
  baseUnit: z.enum(['UNIT', 'FRACTIONAL']),
  price: z.string().nullable(),
  priceVersion: z.number().int(),
  sku: z.string().nullable(),
  barcode: z.string().nullable(),
  categoryId: z.string().nullable().optional(),
  version: z.number().int().positive(),
});

const createResultSchema = itemSchema.omit({ price: true, priceVersion: true }).extend({
  price: z.string().optional(), priceVersion: z.number().int().positive().optional(),
});
const editResultSchema = itemSchema.pick({ id: true, name: true, sku: true, barcode: true, categoryId: true, version: true });
const priceResultSchema = z.object({ itemId: z.string(), price: z.string(), priceVersion: z.number().int(), version: z.number().int(), currency: z.string() });
const createSchema = z.object({
  name: z.string().trim().min(1).max(255),
  type: z.enum(['PRODUCT', 'SERVICE']),
  trackInventory: z.boolean(),
  baseUnit: z.enum(['UNIT', 'FRACTIONAL']),
  sku: z.string(),
  barcode: z.string(),
  categoryId: z.string(),
  price: z.string().trim().refine(value => value === '' || /^(?:0|[1-9]\d{0,17})(?:[.,]\d{1,2})?$/.test(value)),
});
const editSchema = z.object({ name: z.string().trim().min(1).max(255), sku: z.string(), barcode: z.string(), categoryId: z.string() });
const priceSchema = z.object({ price: z.string().regex(/^(?:0|[1-9]\d{0,17})\.\d{2}$/) });
const structuralSchema = z.object({
  type: z.enum(['PRODUCT', 'SERVICE']),
  baseUnit: z.enum(['UNIT', 'FRACTIONAL']),
  trackInventory: z.boolean(),
});

type CreateValues = z.infer<typeof createSchema>;
type EditValues = z.infer<typeof editSchema>;
type PriceValues = z.infer<typeof priceSchema>;
type StructuralValues = z.infer<typeof structuralSchema>;
export type ManagedItem = z.infer<typeof itemSchema>;

const client = new ApiClient();

async function csrfToken(): Promise<string> {
  const result = await client.request('/auth/csrf', {
    method: 'GET',
    parse: (value) => z.object({ csrfToken: z.string() }).parse(value),
  });
  if (!result) throw new Error('CSRF unavailable');
  return result.csrfToken;
}

export async function loadManagedItems(organizationId: string): Promise<ManagedItem[]> {
  const result = await client.request('/catalog/items/manage', {
    method: 'GET',
    organizationId,
    parse: (value) => z.object({ items: z.array(itemSchema) }).parse(value),
  });
  if (!result) throw new Error('Empty items response');
  return result.items;
}

export async function createCatalogItem(organizationId: string, input: {
  name: string; type: 'PRODUCT' | 'SERVICE'; trackInventory?: boolean; baseUnit: 'UNIT' | 'FRACTIONAL';
  sku: string | null; barcode: string | null; categoryId?: string | null; price?: string;
}) {
  const result = await client.request('/catalog/items', {
    method: 'POST',
    organizationId,
    csrfToken: await csrfToken(),
    idempotencyKey: crypto.randomUUID(),
    body: input,
    parse: (value) => createResultSchema.parse(value),
  });
  if (!result) throw new Error('Empty item response');
  return result;
}

export async function editCatalogItem(organizationId: string, id: string, version: number,
  input: { name: string; sku: string | null; barcode: string | null; categoryId?: string | null }) {
  const result = await client.request(`/catalog/items/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    organizationId,
    csrfToken: await csrfToken(),
    idempotencyKey: crypto.randomUUID(),
    ifMatch: String(version),
    body: input,
    parse: (value) => editResultSchema.parse(value),
  });
  if (!result) throw new Error('Empty item response');
  return result;
}

export async function setCatalogPrice(organizationId: string, id: string, version: number, price: string) {
  const result = await client.request(`/catalog/items/${encodeURIComponent(id)}/price`, {
    method: 'PATCH',
    organizationId,
    csrfToken: await csrfToken(),
    idempotencyKey: crypto.randomUUID(),
    ifMatch: String(version),
    body: { price },
    parse: (value) => priceResultSchema.parse(value),
  });
  if (!result) throw new Error('Empty price response');
  return result;
}

export async function changeCatalogItemStatus(
  organizationId: string,
  id: string,
  version: number,
  status: 'ACTIVE' | 'INACTIVE',
) {
  const result = await client.request(`/catalog/items/${encodeURIComponent(id)}/status`, {
    method: 'PATCH',
    organizationId,
    csrfToken: await csrfToken(),
    idempotencyKey: crypto.randomUUID(),
    ifMatch: String(version),
    body: { status },
    parse: (value) => itemSchema.pick({ id: true, status: true, version: true }).parse(value),
  });
  if (!result) throw new Error('Empty status response');
  return result;
}

export async function deleteCatalogItem(
  organizationId: string,
  id: string,
  version: number,
) {
  const result = await client.request(`/catalog/items/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    organizationId,
    csrfToken: await csrfToken(),
    idempotencyKey: crypto.randomUUID(),
    ifMatch: String(version),
    parse: (value) => z.object({ id: z.string(), deleted: z.literal(true) }).parse(value),
  });
  if (!result) throw new Error('Empty delete response');
  return result;
}

export async function changeCatalogItemStructure(
  organizationId: string,
  id: string,
  version: number,
  input: { type: 'PRODUCT' | 'SERVICE'; baseUnit: 'UNIT' | 'FRACTIONAL'; trackInventory?: boolean },
) {
  const result = await client.request(`/catalog/items/${encodeURIComponent(id)}/structure`, {
    method: 'PATCH',
    organizationId,
    csrfToken: await csrfToken(),
    idempotencyKey: crypto.randomUUID(),
    ifMatch: String(version),
    body: input,
    parse: (value) => itemSchema.pick({ id: true, type: true, baseUnit: true, trackInventory: true, version: true }).parse(value),
  });
  if (!result) throw new Error('Empty structure response');
  return result;
}

export async function lookupSimilarCatalogNames(organizationId: string, name: string): Promise<string[]> {
  const result = await client.request(`/catalog/items/similar?name=${encodeURIComponent(name)}`, {
    method: 'GET',
    organizationId,
    parse: (value) => z.object({ names: z.array(z.string()) }).parse(value),
  });
  return result?.names ?? [];
}

export function explainCatalogError(cause: unknown): ApiProblemError {
  if (cause instanceof ApiProblemError || (typeof cause === 'object' && cause !== null && 'code' in cause)) {
    const errorObj = cause as { code: string; status?: number; message?: string; traceId?: string };
    const code = errorObj.code;
    const status = errorObj.status ?? 409;
    let message = errorObj.message ?? 'Operación no permitida.';

    if (code === 'CATALOG_ITEM_DELETE_BLOCKED_BY_HISTORY') {
      message = 'El ítem posee referencias históricas y solo puede desactivarse.';
    } else if (code === 'CATALOG_ITEM_DELETE_BLOCKED_BY_OFFLINE_UNCERTAINTY') {
      message = 'El ítem pudo haber sido utilizado en operaciones offline pendientes y solo puede desactivarse.';
    } else if (code === 'CATALOG_ITEM_STRUCTURAL_CHANGE_BLOCKED_BY_HISTORY') {
      message = 'El ítem posee referencias históricas y no permite cambios estructurales. Creá un nuevo ítem si necesitás otra configuración.';
    } else if (code === 'CATALOG_ITEM_STRUCTURAL_CHANGE_BLOCKED_BY_OFFLINE_UNCERTAINTY') {
      message = 'El ítem puede tener operaciones offline pendientes bajo la configuración actual. Sincronizá los dispositivos antes de intentar el cambio.';
    } else if (code === 'CATALOG_ITEM_CATEGORY_NOT_AVAILABLE') {
      message = 'La categoría no está disponible. Recargá las categorías y elegí una activa o Sin categoría.';
    } else if (code === 'VERSION_CONFLICT') {
      message = 'El ítem cambió desde que lo cargaste. Volvé a cargar antes de guardar.';
    } else if (code === 'CATALOG_ITEM_STATUS_UNCHANGED') {
      message = 'El ítem ya se encuentra en el estado solicitado.';
    } else if (code === 'CATALOG_ITEM_SERVICE_TRACK_INVENTORY_NOT_ALLOWED') {
      message = 'Los servicios no pueden tener control de inventario.';
    }
    return new ApiProblemError({ status, code, message, traceId: errorObj.traceId });
  }
  return new ApiProblemError({ status: 0, code: 'REQUEST_FAILED', message: 'No pudimos guardar el ítem. Intentá nuevamente.' });
}

export function CatalogItemManagement({
  organizationId,
  items,
  categories = [],
  branchName,
  stocks,
  stockFailed = false,
  onReload,
  onCreate = createCatalogItem,
  onEdit = editCatalogItem,
  onPrice = setCatalogPrice,
  onLookupSimilar = lookupSimilarCatalogNames,
  onChangeStatus = changeCatalogItemStatus,
  onDelete = deleteCatalogItem,
  onChangeStructure = changeCatalogItemStructure,
}: {
  organizationId: string;
  items: ManagedItem[];
  categories?: ManagedCategory[];
  branchName?: string | undefined;
  stocks?: readonly StockItem[] | undefined;
  stockFailed?: boolean;
  onReload: () => void;
  onCreate?: typeof createCatalogItem;
  onEdit?: typeof editCatalogItem;
  onPrice?: typeof setCatalogPrice;
  onLookupSimilar?: typeof lookupSimilarCatalogNames;
  onChangeStatus?: typeof changeCatalogItemStatus;
  onDelete?: typeof deleteCatalogItem;
  onChangeStructure?: typeof changeCatalogItemStructure;
}) {
  const [similar, setSimilar] = useState<string[]>([]);
  const [error, setError] = useState<ApiProblemError | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const form = useForm<CreateValues>({
    resolver: zodResolver(createSchema),
    defaultValues: {
      name: '', type: 'PRODUCT', trackInventory: false, baseUnit: 'UNIT', sku: '', barcode: '', categoryId: '', price: '',
    },
  });
  const type = form.watch('type');

  async function submit(values: CreateValues) {
    setError(null);
    setMessage('');
    setBusy(true);
    try {
      await onCreate(organizationId, {
        name: values.name.trim(),
        type: values.type,
        baseUnit: values.baseUnit,
        ...(values.type === 'PRODUCT' ? { trackInventory: values.trackInventory } : {}),
        sku: values.sku.trim() || null,
        barcode: values.barcode.trim() || null,
        categoryId: values.categoryId || null,
        ...(values.price === '' ? {} : { price: Money.from(values.price.replace(',', '.')).toString() }),
      });
      form.reset();
      setSimilar([]);
      setCreating(false);
      setMessage(values.price === '' ? 'Ítem creado. Podés definir su precio desde el listado.' : 'Ítem creado con precio de venta.');
      onReload();
    } catch (cause) {
      setError(explainCatalogError(cause));
    } finally {
      setBusy(false);
    }
  }

  async function findSimilar() {
    const name = form.getValues('name').trim();
    if (!name) { setSimilar([]); return; }
    try { setSimilar(await onLookupSimilar(organizationId, name)); }
    catch { setSimilar([]); }
  }

  return (
    <section className={ui.page} aria-labelledby="items-heading">
      <PageHeader id="items-heading" title="Inventario" subtitle="Gestioná tus productos, precios y existencias.">
        <CreateButton label="Nuevo producto" open={creating} controls="new-catalog-item" onClick={() => setCreating(value => !value)} />
      </PageHeader>
      <CatalogTabs />
      {creating ? <div id="new-catalog-item" className={`${ui.card} ${ui.padded}`}>
        <form className={styles.page} onSubmit={form.handleSubmit(submit)} noValidate>
        <h2>Nuevo producto o servicio</h2>
        <div className={`${styles.fields} ${styles.itemCreateFields}`}>
          <div>
            <label htmlFor="item-new-name">Nombre del ítem nuevo</label>
            <input
              id="item-new-name"
              aria-invalid={!!form.formState.errors.name}
              {...form.register('name', { onBlur: () => void findSimilar() })}
            />
            {form.formState.errors.name ? <p role="alert">Ingresá un nombre de hasta 255 caracteres.</p> : null}
          </div>
          <div>
            <label htmlFor="item-new-type">Tipo</label>
            <select id="item-new-type" {...form.register('type')}>
              <option value="PRODUCT">Producto</option>
              <option value="SERVICE">Servicio</option>
            </select>
          </div>
          <div>
            <label htmlFor="item-new-unit">Unidad base</label>
            <select id="item-new-unit" {...form.register('baseUnit')}>
              <option value="UNIT">Unidad</option>
              <option value="FRACTIONAL">Fraccionable</option>
            </select>
          </div>
        </div>
        <div className={`${styles.fields} ${styles.itemCreateFields}`}>
          <div>
            <label htmlFor="item-new-category">Categoría del ítem nuevo</label>
            <select id="item-new-category" {...form.register('categoryId')}>
              <CategoryOptions categories={categories} />
            </select>
            {!categories.some(category => category.status === 'ACTIVE') ? <p>No hay categorías activas. Podés crearlas en Categorías de catálogo.</p> : null}
          </div>
          <div>
            <label htmlFor="item-new-price">Precio de venta opcional</label>
            <input id="item-new-price" inputMode="decimal" aria-invalid={!!form.formState.errors.price}
              aria-describedby={form.formState.errors.price ? 'item-new-price-hint item-new-price-error' : 'item-new-price-hint'} {...form.register('price')} />
            <p id="item-new-price-hint">Usá hasta dos decimales, por ejemplo 1500,50. Si lo dejás vacío, podés definirlo después.</p>
            {form.formState.errors.price ? <p id="item-new-price-error" role="alert">Ingresá un precio igual o mayor a cero, con hasta dos decimales.</p> : null}
          </div>
          <div>
            <label htmlFor="item-new-sku">SKU opcional</label>
            <input id="item-new-sku" {...form.register('sku')} />
          </div>
          <div>
            <label htmlFor="item-new-barcode">Código de barras opcional</label>
            <input id="item-new-barcode" {...form.register('barcode')} />
          </div>
        </div>
        {type === 'PRODUCT' ? (
          <div className={styles.checks}>
            <label>
              <input type="checkbox" {...form.register('trackInventory')} />
              Controlar inventario
            </label>
          </div>
        ) : (
          <p>Los servicios no controlan inventario.</p>
        )}
        <SimilarNameWarning similarNames={similar} />
        <button type="submit" disabled={busy}>{busy ? 'Creando…' : 'Crear ítem'}</button>
        </form>
      </div> : null}
      <ErrorSummary error={error} />
      {message ? <p role="status" className={ui.status}>{message}</p> : null}

      <CatalogBrowser label="Tus productos y servicios" items={items} categories={categories} branchName={branchName} stocks={stocks} stockFailed={stockFailed}
        emptyText="No hay ítems registrados." renderRow={(item, cells) => <ItemRow key={item.id} organizationId={organizationId} item={item} cells={cells}
          categories={categories} stock={stockFailed || !branchName ? undefined : stocks?.find(entry => entry.itemId === item.id)}
          onReload={onReload} onEdit={onEdit} onPrice={onPrice} onChangeStatus={onChangeStatus} onDelete={onDelete} onChangeStructure={onChangeStructure} />} />
    </section>
  );
}

type ItemActions = {
  organizationId: string;
  item: ManagedItem;
  categories: ManagedCategory[];
  onReload: () => void;
  onEdit: typeof editCatalogItem;
  onPrice: typeof setCatalogPrice;
  onChangeStatus: typeof changeCatalogItemStatus;
  onDelete: typeof deleteCatalogItem;
  onChangeStructure: typeof changeCatalogItemStructure;
};

function ItemRow({ cells, stock, ...actions }: ItemActions & { cells: ReactNode; stock: StockItem | undefined }) {
  const { organizationId, item, categories, onReload, onChangeStatus } = actions;
  const [mode, setMode] = useState<'closed' | 'edit' | 'stock' | 'detail'>('closed');
  const [error, setError] = useState<ApiProblemError | null>(null);
  const [busy, setBusy] = useState(false);
  const panelId = `product-panel-${item.id}`;
  const open = (next: typeof mode) => { setError(null); setMode(next); };
  async function toggleStatus() {
    setError(null); setBusy(true);
    try { await onChangeStatus(organizationId, item.id, item.version, item.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE'); onReload(); }
    catch (cause) { setError(explainCatalogError(cause)); }
    finally { setBusy(false); }
  }
  return <>
    <tr data-muted={item.status === 'INACTIVE'}>{cells}<td className={ui.actions}><div>
      <button type="button" className={ui.iconButton} aria-label={`Editar ${item.name}`} aria-expanded={mode === 'edit'} aria-controls={panelId}
        onClick={() => open(mode === 'edit' ? 'closed' : 'edit')}><NavIcon name="pencil" /></button>
      <RowMenu label={`Más acciones de ${item.name}`}>
        {canChangeStock('ADMIN', item, stock) ? <button type="button" onClick={() => open('stock')}><EntityAction label="Cambiar stock" name={`de ${item.name}`} /></button> : null}
        <button type="button" onClick={() => open('detail')}><EntityAction label="Ver ficha" name={`de ${item.name}`} /></button>
        <button type="button" disabled={busy} onClick={() => void toggleStatus()}><EntityAction label={item.status === 'ACTIVE' ? 'Desactivar' : 'Activar'} name={item.name} /></button>
      </RowMenu>
    </div></td></tr>
    {mode !== 'closed' || error ? <tr className={ui.expanded}><td colSpan={catalogColumns}><div id={panelId} className={styles.page}>
      <ErrorSummary error={error} />
      {mode === 'edit' ? <ItemEditor {...actions} onClose={() => open('closed')} /> : null}
      {mode === 'detail' ? <CatalogItemDetails item={item} stock={stock}
        categoryName={categories.find(category => category.id === item.categoryId)?.name ?? (item.categoryId ? 'No disponible' : 'Sin categoría')} /> : null}
      {mode === 'stock' && stock ? <CatalogProductStockActions organizationId={organizationId} role="ADMIN" stock={stock} onReload={onReload} /> : null}
      <div className={styles.actions}><button type="button" aria-label={`Cerrar ${item.name}`} onClick={() => open('closed')}>Cerrar</button></div>
    </div></td></tr> : null}
  </>;
}

function ItemEditor({
  organizationId,
  item,
  categories,
  onReload,
  onEdit,
  onPrice,
  onChangeStatus,
  onDelete,
  onChangeStructure,
  onClose,
}: ItemActions & { onClose: () => void }) {
  const [nextStatus, setNextStatus] = useState<'ACTIVE' | 'INACTIVE'>(item.status);
  const [error, setError] = useState<ApiProblemError | null>(null);
  const [busy, setBusy] = useState(false);
  const edit = useForm<EditValues>({
    resolver: zodResolver(editSchema),
    defaultValues: {
      name: item.name, sku: item.sku ?? '', barcode: item.barcode ?? '', categoryId: item.categoryId ?? '',
    },
  });
  const price = useForm<PriceValues>({ resolver: zodResolver(priceSchema), defaultValues: { price: item.price ?? '' } });
  const structure = useForm<StructuralValues>({
    resolver: zodResolver(structuralSchema),
    defaultValues: {
      type: item.type,
      baseUnit: item.baseUnit,
      trackInventory: item.trackInventory,
    },
  });
  const structureType = structure.watch('type');

  async function saveEdit(values: EditValues) {
    setError(null);
    setBusy(true);
    try {
      await onEdit(organizationId, item.id, item.version, {
        name: values.name.trim(),
        sku: values.sku.trim() || null,
        barcode: values.barcode.trim() || null,
        categoryId: values.categoryId || null,
      });
      onClose();
      onReload();
    } catch (cause) {
      setError(explainCatalogError(cause));
    } finally {
      setBusy(false);
    }
  }

  async function savePrice(values: PriceValues) {
    setError(null);
    setBusy(true);
    try {
      await onPrice(organizationId, item.id, item.version, values.price);
      onClose();
      onReload();
    } catch (cause) {
      setError(explainCatalogError(cause));
    } finally {
      setBusy(false);
    }
  }

  async function toggleStatus() {
    setError(null);
    setBusy(true);
    try {
      await onChangeStatus(organizationId, item.id, item.version, nextStatus);
      onReload();
    } catch (cause) {
      setError(explainCatalogError(cause));
    } finally {
      setBusy(false);
    }
  }

  async function saveStructure(values: StructuralValues) {
    setError(null);
    setBusy(true);
    try {
      await onChangeStructure(organizationId, item.id, item.version, {
        type: values.type,
        baseUnit: values.baseUnit,
        ...(values.type === 'PRODUCT' ? { trackInventory: values.trackInventory } : { trackInventory: false }),
      });
      onClose();
      onReload();
    } catch (cause) {
      setError(explainCatalogError(cause));
    } finally {
      setBusy(false);
    }
  }

  async function confirmDelete() {
    setError(null);
    setBusy(true);
    try {
      await onDelete(organizationId, item.id, item.version);
      onClose();
      onReload();
    } catch (cause) {
      setError(explainCatalogError(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div className={catalogStyles.editorBody}>
      <ErrorSummary error={error} />
      <p>Guardá cada apartado para aplicar sus cambios.</p>
        <form onSubmit={edit.handleSubmit(saveEdit)} noValidate>
          <h2>Datos del producto</h2>
          <p>
            {item.type === 'PRODUCT' ? 'Producto' : 'Servicio'} · {item.baseUnit === 'UNIT' ? 'Unidad' : 'Fraccionable'} · {item.trackInventory ? 'Control de inventario' : 'Sin control de inventario'}
          </p>
          <div className={styles.fields}>
            <div>
              <label htmlFor={`edit-name-${item.id}`}>Nombre de {item.name}</label>
              <input id={`edit-name-${item.id}`} aria-invalid={!!edit.formState.errors.name} {...edit.register('name')} />
              {edit.formState.errors.name ? <p role="alert">Ingresá un nombre válido.</p> : null}
            </div>
            <div>
              <label htmlFor={`edit-category-${item.id}`}>Categoría de {item.name}</label>
              <select id={`edit-category-${item.id}`} {...edit.register('categoryId')}>
                <CategoryOptions categories={categories} currentId={item.categoryId} />
              </select>
            </div>
            <div>
              <label htmlFor={`edit-sku-${item.id}`}>SKU de {item.name}</label>
              <input id={`edit-sku-${item.id}`} {...edit.register('sku')} />
            </div>
            <div>
              <label htmlFor={`edit-barcode-${item.id}`}>Código de barras de {item.name}</label>
              <input id={`edit-barcode-${item.id}`} {...edit.register('barcode')} />
            </div>
          </div>
          <button type="submit" disabled={busy}><EntityAction label="Guardar cambios" name={`de ${item.name}`} /></button>
        </form>
        <form onSubmit={price.handleSubmit(savePrice)} noValidate>
          <h2>Precio de venta</h2>
          <label htmlFor={`price-${item.id}`}>Precio nuevo de {item.name}</label>
          <input
            id={`price-${item.id}`}
            inputMode="decimal"
            aria-invalid={!!price.formState.errors.price}
            {...price.register('price')}
          />
          {price.formState.errors.price ? <p role="alert">Ingresá un importe con dos decimales, por ejemplo 150.00.</p> : null}
          <button type="submit" disabled={busy}><EntityAction label="Guardar precio" name={`de ${item.name}`} /></button>
        </form>
        <form onSubmit={structure.handleSubmit(saveStructure)} noValidate>
          <h2>Estructura de {item.name}</h2>
          <div className={styles.fields}>
            <div>
              <label htmlFor={`structure-type-${item.id}`}>Tipo estructural de {item.name}</label>
              <select id={`structure-type-${item.id}`} {...structure.register('type')}>
                <option value="PRODUCT">Producto</option>
                <option value="SERVICE">Servicio</option>
              </select>
            </div>
            <div>
              <label htmlFor={`structure-unit-${item.id}`}>Unidad de {item.name}</label>
              <select id={`structure-unit-${item.id}`} {...structure.register('baseUnit')}>
                <option value="UNIT">Unidad</option>
                <option value="FRACTIONAL">Fraccionable</option>
              </select>
            </div>
          </div>
          {structureType === 'PRODUCT' ? (
            <div className={styles.checks}>
              <label>
                <input type="checkbox" {...structure.register('trackInventory')} />
                Controlar inventario
              </label>
            </div>
          ) : (
            <p>Los servicios no controlan inventario.</p>
          )}
          <button type="submit" disabled={busy}><EntityAction label="Guardar estructura" name={`de ${item.name}`} /></button>
        </form>
      <form onSubmit={event => { event.preventDefault(); void toggleStatus(); }}>
        <h2>Disponibilidad</h2>
        <label htmlFor={`edit-status-${item.id}`}>Estado de {item.name}</label>
        <select id={`edit-status-${item.id}`} value={nextStatus} disabled={busy} onChange={event => setNextStatus(event.target.value === 'ACTIVE' ? 'ACTIVE' : 'INACTIVE')}>
          <option value="ACTIVE">Activo</option>
          <option value="INACTIVE">Inactivo</option>
        </select>
        <button type="submit" disabled={busy || nextStatus === item.status}><EntityAction label="Guardar estado" name={`de ${item.name}`} /></button>
      </form>
      <details className={catalogStyles.deleteSection}>
        <summary>Eliminar {item.name}</summary>
        <div role="region" aria-label={`Confirmar eliminación de ${item.name}`}>
          <p>¿Confirmás eliminar definitivamente {item.name}?</p>
          <p>Si el ítem posee referencias históricas o incertidumbre offline, la operación será rechazada y deberás desactivarlo.</p>
          <div className={styles.actions}>
            <button type="button" onClick={() => void confirmDelete()} disabled={busy}>
              <EntityAction label="Confirmar eliminación" name={`de ${item.name}`} />
            </button>
            <button type="button" onClick={onClose} disabled={busy}>
              Cancelar
            </button>
          </div>
        </div>
      </details>
      </div>
    </div>
  );
}

function CategoryOptions({ categories, currentId }: { categories: ManagedCategory[]; currentId?: string | null | undefined }) {
  return <>
    <option value="">Sin categoría</option>
    {currentId && !categories.some(category => category.id === currentId)
      ? <option value={currentId} disabled>Categoría actual (no disponible)</option> : null}
    {categories.filter(category => category.status === 'ACTIVE' || category.id === currentId).map(category =>
      <option key={category.id} value={category.id} disabled={category.status === 'INACTIVE'}>
        {category.name}{category.status === 'INACTIVE' ? ' (inactiva)' : ''}
      </option>)}
  </>;
}
