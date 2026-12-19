'use client';

import { useRef, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { categoryIconSchema } from '@uconext/shared';

import { ConfirmQuestion } from '../../components/confirm-action';
import { ErrorSummary } from '../../components/error-summary';
import { NavIcon } from '../../components/nav-icons';
import { CreateButton, PageHeader, Pill, RowMenu, sectionStyles as ui } from '../../components/section/section';
import { ApiClient, ApiProblemError } from '../../lib/api/client';
import { CatalogTabs } from './catalog-tabs';
import styles from '../identity/management.module.css';
import { CategoryIconPicker } from './components/category-icon-picker';
import { CategoryIcon } from './components/category-icon';
import { EntityAction } from '../../components/entity-action';

const categorySchema = z.object({ id: z.string(), name: z.string(), status: z.enum(['ACTIVE', 'INACTIVE']), version: z.number().int().positive(), icon: categoryIconSchema.optional() });
const categoriesSchema = z.object({ categories: z.array(categorySchema) });
const nameSchema = z.object({ name: z.string().trim().min(1).max(255) });
export type ManagedCategory = z.infer<typeof categorySchema>;
const client = new ApiClient();

async function csrfToken(): Promise<string> {
  const result = await client.request('/auth/csrf', { method: 'GET', parse: (value) => z.object({ csrfToken: z.string() }).parse(value) });
  if (!result) throw new Error('CSRF unavailable');
  return result.csrfToken;
}

export async function loadManagedCategories(organizationId: string): Promise<ManagedCategory[]> {
  const result = await client.request('/catalog/categories', { method: 'GET', organizationId, parse: (value) => categoriesSchema.parse(value) });
  if (!result) throw new Error('Empty categories response');
  return result.categories;
}

export async function createCatalogCategory(organizationId: string, name: string, icon?: string | null): Promise<ManagedCategory> {
  const result = await client.request('/catalog/categories', { method: 'POST', organizationId,
    csrfToken: await csrfToken(), idempotencyKey: crypto.randomUUID(), body: { name, ...(icon === undefined ? {} : { icon }) }, parse: (value) => categorySchema.parse(value) });
  if (!result) throw new Error('Empty category response');
  return result;
}

export async function changeCatalogCategoryStatus(organizationId: string, id: string, version: number, status: 'ACTIVE' | 'INACTIVE'): Promise<ManagedCategory> {
  const result = await client.request(`/catalog/categories/${encodeURIComponent(id)}/status`, { method: 'PATCH', organizationId,
    csrfToken: await csrfToken(), ifMatch: String(version), idempotencyKey: crypto.randomUUID(), body: { status }, parse: (value) => categorySchema.parse(value) });
  if (!result) throw new Error('Empty category response');
  return result;
}

export async function updateCatalogCategory(organizationId: string, id: string, version: number, name: string, icon?: string | null): Promise<ManagedCategory> {
  const result = await client.request(`/catalog/categories/${encodeURIComponent(id)}`, { method: 'PATCH', organizationId,
    csrfToken: await csrfToken(), ifMatch: String(version), idempotencyKey: crypto.randomUUID(), body: { name, ...(icon === undefined ? {} : { icon }) }, parse: (value) => categorySchema.parse(value) });
  if (!result) throw new Error('Empty category response');
  return result;
}

export async function deleteCatalogCategory(organizationId: string, id: string, version: number): Promise<{ id: string; deleted: true }> {
  const result = await client.request(`/catalog/categories/${encodeURIComponent(id)}`, { method: 'DELETE', organizationId,
    csrfToken: await csrfToken(), ifMatch: String(version), idempotencyKey: crypto.randomUUID(),
    parse: (value) => z.object({ id: z.string(), deleted: z.literal(true) }).parse(value) });
  if (!result) throw new Error('Empty category response');
  return result;
}

function explainError(cause: unknown): ApiProblemError {
  if (cause instanceof ApiProblemError) {
    const message = cause.code === 'CATEGORY_DELETE_BLOCKED_BY_HISTORY'
      ? 'Esta categoría tiene historial confirmado. Podés desactivarla, pero no eliminarla.'
      : cause.code === 'CATEGORY_DELETE_BLOCKED_BY_OFFLINE_EXPOSURE' || cause.code === 'CATEGORY_DELETE_BARRIER_NOT_INTEGRATED'
        ? 'Esta categoría pudo estar en operaciones offline pendientes. Sincronizá los dispositivos y confirmá el checkpoint; mientras tanto podés desactivarla.'
        : cause.code === 'VERSION_CONFLICT'
          ? 'La categoría cambió desde que la cargaste. Volvé a cargarla antes de intentar nuevamente.'
          : cause.message;
    return new ApiProblemError({ status: cause.status, code: cause.code, message, traceId: cause.traceId });
  }
  return new ApiProblemError({ status: 0, code: 'REQUEST_FAILED', message: 'No pudimos completar la operación. Intentá nuevamente.' });
}

export function CatalogCategoryManagement({ organizationId, categories, onReload,
  onCreate = createCatalogCategory, onUpdate = updateCatalogCategory, onChangeStatus = changeCatalogCategoryStatus, onDelete = deleteCatalogCategory, kind = 'catalog',
}: {
  organizationId: string;
  categories: ManagedCategory[];
  onReload: () => void;
  onCreate?: typeof createCatalogCategory;
  onUpdate?: typeof updateCatalogCategory;
  onChangeStatus?: typeof changeCatalogCategoryStatus;
  onDelete?: typeof deleteCatalogCategory;
  kind?: 'catalog' | 'expense';
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiProblemError | null>(null);
  const [message, setMessage] = useState('');
  const [creating, setCreating] = useState(categories.length === 0);
  const [newIcon, setNewIcon] = useState<string | null>(null);
  const { register, handleSubmit, reset, formState: { errors } } = useForm<z.infer<typeof nameSchema>>({
    resolver: zodResolver(nameSchema), defaultValues: { name: '' },
  });
  async function perform(operation: () => Promise<unknown>, success: string) {
    setError(null); setMessage(''); setBusy(true);
    try { await operation(); setMessage(success); onReload(); return true; }
    catch (cause) { setError(explainError(cause)); return false; }
    finally { setBusy(false); }
  }
  const expense = kind === 'expense';
  return <section className={ui.page} aria-labelledby="category-heading">
    <PageHeader id="category-heading" title={expense ? 'Categorías de gasto' : 'Categorías de catálogo'}
      subtitle={expense ? 'Para ordenar tus gastos. Solo las activas se pueden usar en gastos nuevos.' : 'Organizá productos y servicios. Una categoría es opcional para cada ítem.'}>
      <CreateButton label="Nueva categoría" open={creating} controls="category-create" onClick={() => setCreating(!creating)} />
    </PageHeader>
    {expense ? null : <CatalogTabs />}
    <ErrorSummary error={error} />
    {message ? <p role="status" className={ui.status}>{message}</p> : null}
    {creating ? <form id="category-create" className={`${styles.page} ${ui.card} ${ui.padded} ${ui.formCard}`} onSubmit={handleSubmit(({ name }) => perform(async () => {
      if (!expense && newIcon !== null) await onCreate(organizationId, name.trim(), newIcon);
      else await onCreate(organizationId, name.trim());
      reset(); setNewIcon(null); setCreating(false);
    }, 'Categoría creada.'))} noValidate>
      <h2>Datos de la categoría nueva</h2>
      <div className={styles.fields}><div><label htmlFor="category-name">Nombre de la categoría</label>
        <input id="category-name" aria-invalid={!!errors.name} {...register('name')} />
        {errors.name ? <p role="alert">Ingresá un nombre de hasta 255 caracteres.</p> : null}</div></div>
      {!expense ? <CategoryIconPicker value={newIcon} onChange={setNewIcon} disabled={busy} /> : null}
      <button type="submit" disabled={busy}>{busy ? 'Guardando…' : 'Crear categoría'}</button>
    </form> : null}
    <section className={ui.tableCard} aria-label="Listado de categorías">
      {categories.length === 0 ? <div className={ui.empty}><p>Todavía no hay categorías.</p></div> : <table className={ui.table}>
        <caption>Listado de categorías</caption>
        <thead><tr><th scope="col">Categoría</th><th scope="col">Estado</th><th scope="col"><span className={ui.hidden}>Acciones</span></th></tr></thead>
        <tbody>{categories.map((category) => <CategoryRow key={category.id} category={category} busy={busy} editable={!expense}
          onUpdate={(name, icon) => perform(() => icon === undefined ? onUpdate(organizationId, category.id, category.version, name)
            : onUpdate(organizationId, category.id, category.version, name, icon), 'Categoría actualizada.')}
          onToggle={() => perform(() => onChangeStatus(organizationId, category.id, category.version, category.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE'),
            category.status === 'ACTIVE' ? 'Categoría desactivada.' : 'Categoría activada.')}
          onDelete={() => perform(() => onDelete(organizationId, category.id, category.version), 'Categoría eliminada.')} />)}</tbody>
      </table>}
      <div className={ui.footer}><p>{categories.length} {categories.length === 1 ? 'categoría' : 'categorías'}</p></div>
    </section>
  </section>;
}

function CategoryRow({ category, busy, editable, onUpdate, onToggle, onDelete }: {
  category: ManagedCategory; busy: boolean; editable: boolean;
  onUpdate: (name: string, icon?: string | null) => Promise<boolean>; onToggle: () => Promise<boolean>; onDelete: () => Promise<boolean>;
}) {
  const [mode, setMode] = useState<'closed' | 'edit' | 'delete'>('closed');
  const [icon, setIcon] = useState<string | null>(category.icon ?? null);
  const row = useRef<HTMLTableRowElement>(null);
  const form = useForm<z.infer<typeof nameSchema>>({ resolver: zodResolver(nameSchema), defaultValues: { name: category.name } });
  const active = category.status === 'ACTIVE';
  const panelId = `category-panel-${category.id}`;
  const open = (next: typeof mode) => { form.reset({ name: category.name }); setIcon(category.icon ?? null); setMode(next); };
  // The action that opened the panel may be in a closed menu, so focus returns to the row's first control.
  const close = () => { open('closed'); row.current?.querySelector<HTMLElement>('button, summary')?.focus(); };
  return <>
    <tr ref={row} data-muted={!active}>
      <th scope="row"><span className={ui.identity}>{editable ? <CategoryIcon icon={category.icon} /> : null}<strong>{category.name}</strong></span></th>
      <td data-label="Estado"><Pill tone={active ? 'success' : 'neutral'}>{active ? 'Activa' : 'Inactiva'}</Pill></td>
      <td className={ui.actions}><div>
        {editable ? <button type="button" className={ui.iconButton} disabled={busy} aria-label={`Editar ${category.name}`} aria-expanded={mode === 'edit'}
          aria-controls={panelId} onClick={() => open(mode === 'edit' ? 'closed' : 'edit')}><NavIcon name="pencil" /></button> : null}
        <RowMenu label={`Más acciones de ${category.name}`}>
          <button type="button" disabled={busy} onClick={() => void onToggle()}><EntityAction label={active ? 'Desactivar' : 'Activar'} name={category.name} /></button>
          <button type="button" data-danger="true" disabled={busy} onClick={() => open('delete')}><EntityAction label="Eliminar" name={category.name} /></button>
        </RowMenu>
      </div></td>
    </tr>
    {mode !== 'closed' ? <tr className={ui.expanded}><td colSpan={3}><div id={panelId} className={styles.page}>
      {mode === 'edit' ? <form className={styles.page} noValidate onSubmit={form.handleSubmit(async ({ name }) => {
        if (await (icon === (category.icon ?? null) ? onUpdate(name.trim()) : onUpdate(name.trim(), icon))) setMode('closed');
      })}>
        <div className={styles.fields}><div><label htmlFor={`category-edit-${category.id}`}>Nuevo nombre de {category.name}</label>
          <input id={`category-edit-${category.id}`} autoFocus aria-invalid={!!form.formState.errors.name}
            aria-describedby={form.formState.errors.name ? `category-edit-error-${category.id}` : undefined} {...form.register('name')} />
          {form.formState.errors.name ? <p id={`category-edit-error-${category.id}`} role="alert">Ingresá un nombre de hasta 255 caracteres.</p> : null}</div></div>
        <CategoryIconPicker value={icon} onChange={setIcon} disabled={busy} label={`Cambiar icono de ${category.name}`} />
        <div className={styles.actions}>
          <button type="submit" disabled={busy}><EntityAction label="Guardar nombre" name={`de ${category.name}`} /></button>
          <button type="button" disabled={busy} onClick={close}><EntityAction label="Cancelar edición" name={`de ${category.name}`} /></button>
        </div>
      </form> : <ConfirmQuestion title={`¿Eliminar ${category.name}?`} confirmLabel="Sí, eliminar la categoría" busy={busy} onBack={close}
        onConfirm={() => { setMode('closed'); void onDelete(); }}>
        <p>La eliminación es definitiva y solo se permite sin historial ni operaciones offline pendientes. Si ya la usaste, desactivala.</p></ConfirmQuestion>}
    </div></td></tr> : null}
  </>;
}
