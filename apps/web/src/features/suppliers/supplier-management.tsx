'use client';

import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { z } from 'zod';

import { ErrorSummary } from '../../components/error-summary';
import { ApiClient, ApiProblemError } from '../../lib/api/client';
import styles from '../identity/management.module.css';
import { EntityAction } from '../../components/entity-action';
import { NavIcon } from '../../components/nav-icons';
import { Choices, CreateButton, InitialsAvatar, Metrics, PageHeader, Pill, RowMenu, SearchField, sectionStyles as ui } from '../../components/section/section';

export interface ManagedSupplier {
  readonly id: string;
  readonly name: string;
  readonly taxId: string | null;
  readonly contact: string | null;
  readonly address: string | null;
  readonly notes: string | null;
  readonly status: 'ACTIVE' | 'INACTIVE';
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

const supplierSchema = z.object({
  id: z.string(),
  name: z.string(),
  taxId: z.string().nullable(),
  contact: z.string().nullable(),
  address: z.string().nullable(),
  notes: z.string().nullable(),
  status: z.enum(['ACTIVE', 'INACTIVE']),
  version: z.number().int().positive(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const listResponseSchema = z.object({
  items: z.array(supplierSchema),
  nextCursor: z.string().nullable(),
});

const formSchema = z.object({
  name: z.string().trim().min(1, 'El nombre es obligatorio.').max(255),
  taxId: z.string().trim().max(64),
  contact: z.string().trim().max(1000),
  address: z.string().trim().max(1000),
  notes: z.string().trim().max(1000),
});

type FormValues = z.infer<typeof formSchema>;
export type Role = 'OWNER' | 'ADMIN' | 'CASHIER' | 'EMPLOYEE';

const client = new ApiClient();

async function csrfToken(): Promise<string> {
  const result = await client.request('/auth/csrf', {
    method: 'GET',
    parse: (value) => z.object({ csrfToken: z.string() }).parse(value),
  });
  if (!result) throw new Error('CSRF unavailable');
  return result.csrfToken;
}

export async function loadSuppliers(organizationId: string, search?: string): Promise<ManagedSupplier[]> {
  const query = search ? `?search=${encodeURIComponent(search)}` : '';
  const result = await client.request(`/suppliers${query}`, {
    method: 'GET',
    organizationId,
    parse: (value) => listResponseSchema.parse(value),
  });
  return result?.items ?? [];
}

export async function createSupplier(
  organizationId: string,
  input: { name: string; taxId?: string | null; contact?: string | null; address?: string | null; notes?: string | null },
): Promise<ManagedSupplier> {
  const result = await client.request('/suppliers', {
    method: 'POST',
    organizationId,
    csrfToken: await csrfToken(),
    idempotencyKey: crypto.randomUUID(),
    body: input,
    parse: (value) => supplierSchema.parse(value),
  });
  if (!result) throw new Error('Empty supplier response');
  return result;
}

export async function editSupplier(
  organizationId: string,
  id: string,
  version: number,
  input: { name?: string; taxId?: string | null; contact?: string | null; address?: string | null; notes?: string | null },
): Promise<ManagedSupplier> {
  const result = await client.request(`/suppliers/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    organizationId,
    csrfToken: await csrfToken(),
    idempotencyKey: crypto.randomUUID(),
    ifMatch: String(version),
    body: input,
    parse: (value) => supplierSchema.parse(value),
  });
  if (!result) throw new Error('Empty supplier response');
  return result;
}

export async function changeSupplierStatus(
  organizationId: string,
  id: string,
  version: number,
  status: 'ACTIVE' | 'INACTIVE',
): Promise<ManagedSupplier> {
  const result = await client.request(`/suppliers/${encodeURIComponent(id)}/status`, {
    method: 'PATCH',
    organizationId,
    csrfToken: await csrfToken(),
    idempotencyKey: crypto.randomUUID(),
    ifMatch: String(version),
    body: { status },
    parse: (value) => supplierSchema.parse(value),
  });
  if (!result) throw new Error('Empty supplier status response');
  return result;
}

export async function deleteSupplier(
  organizationId: string,
  id: string,
  version: number,
): Promise<{ id: string; deleted: true }> {
  const result = await client.request(`/suppliers/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    organizationId,
    csrfToken: await csrfToken(),
    idempotencyKey: crypto.randomUUID(),
    ifMatch: String(version),
    parse: (value) => z.object({ id: z.string(), deleted: z.literal(true) }).parse(value),
  });
  if (!result) throw new Error('Empty delete supplier response');
  return result;
}

export function explainSupplierError(cause: unknown): ApiProblemError {
  if (cause instanceof ApiProblemError || (typeof cause === 'object' && cause !== null && 'code' in cause)) {
    const errorObj = cause as { code: string; status?: number; message?: string; traceId?: string };
    const code = errorObj.code;
    const status = errorObj.status ?? 409;
    let message = errorObj.message ?? 'Operación no permitida.';

    if (code === 'SUPPLIER_DELETE_BLOCKED_BY_HISTORY') {
      message = 'El proveedor posee referencias históricas y solo puede desactivarse.';
    } else if (code === 'SUPPLIER_NAME_CONFLICT') {
      message = 'Ya existe un proveedor con ese nombre en la organización.';
    } else if (code === 'SUPPLIER_TAX_ID_CONFLICT') {
      message = 'Ya existe un proveedor con esa identificación tributaria en la organización.';
    } else if (code === 'VERSION_CONFLICT') {
      message = 'El proveedor cambió desde que lo cargaste. Volvé a cargar antes de guardar.';
    } else if (code === 'SUPPLIER_CREATE_FORBIDDEN' || code === 'SUPPLIER_UPDATE_FORBIDDEN' || code === 'SUPPLIER_STATUS_FORBIDDEN' || code === 'SUPPLIER_DELETE_FORBIDDEN') {
      message = 'Tu rol no tiene permisos para administrar proveedores.';
    }
    return new ApiProblemError({ status, code, message, traceId: errorObj.traceId });
  }
  return new ApiProblemError({ status: 0, code: 'REQUEST_FAILED', message: 'No pudimos completar la operación. Intentá nuevamente.' });
}

const normalize = (text: string) => text.trim().toLocaleLowerCase('es').normalize('NFD').replace(/\p{M}/gu, '');

function supplierInput(values: FormValues) {
  return {
    name: values.name.trim(),
    taxId: values.taxId.trim() || null,
    contact: values.contact.trim() || null,
    address: values.address.trim() || null,
    notes: values.notes.trim() || null,
  };
}

export function SupplierManagement({
  organizationId,
  role,
  suppliers,
  onReload,
  onCreate = createSupplier,
  onEdit = editSupplier,
  onChangeStatus = changeSupplierStatus,
  onDelete = deleteSupplier,
}: {
  organizationId: string;
  role: Role;
  suppliers: ManagedSupplier[];
  onReload: () => void;
  onCreate?: typeof createSupplier;
  onEdit?: typeof editSupplier;
  onChangeStatus?: typeof changeSupplierStatus;
  onDelete?: typeof deleteSupplier;
}) {
  const canManage = role === 'OWNER' || role === 'ADMIN';
  const [error, setError] = useState<ApiProblemError | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(canManage && suppliers.length === 0);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<ManagedSupplier['status'] | null>('ACTIVE');

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: { name: '', taxId: '', contact: '', address: '', notes: '' },
  });

  async function submitCreate(values: FormValues) {
    setError(null);
    setMessage('');
    setBusy(true);
    try {
      await onCreate(organizationId, supplierInput(values));
      form.reset();
      setCreating(false);
      setMessage('Proveedor creado con éxito.');
      onReload();
    } catch (cause) {
      setError(explainSupplierError(cause));
    } finally {
      setBusy(false);
    }
  }

  const count = (status: ManagedSupplier['status']) => suppliers.filter(supplier => supplier.status === status).length;
  const needle = normalize(query);
  const visible = suppliers.filter(supplier => (!filter || supplier.status === filter)
    && [supplier.name, supplier.taxId, supplier.contact].some(value => value !== null && normalize(value).includes(needle)));

  return (
    <section className={ui.page} aria-labelledby="suppliers-heading">
      <PageHeader id="suppliers-heading" title="Proveedores" subtitle="A quién le comprás mercadería y cómo contactarlo.">
        {canManage ? <CreateButton label="Nuevo proveedor" open={creating} controls="supplier-create"
          onClick={() => setCreating(!creating)} /> : null}
      </PageHeader>
      <ErrorSummary error={error} />
      {message ? <p role="status" className={ui.status}>{message}</p> : null}

      {creating ? <section id="supplier-create" className={`${ui.card} ${ui.padded}`} aria-labelledby="supplier-create-heading">
        <h2 id="supplier-create-heading">Datos del proveedor nuevo</h2>
        <form className={styles.page} onSubmit={form.handleSubmit(submitCreate)} noValidate>
          <div className={styles.fields}>
            <div>
              <label htmlFor="supplier-new-name">Nombre del proveedor nuevo</label>
              <input id="supplier-new-name" aria-invalid={!!form.formState.errors.name} {...form.register('name')} />
              {form.formState.errors.name ? <p role="alert">{form.formState.errors.name.message}</p> : null}
            </div>
            <div>
              <label htmlFor="supplier-new-taxid">CUIT/Identificación tributaria opcional</label>
              <input id="supplier-new-taxid" {...form.register('taxId')} />
            </div>
            <div>
              <label htmlFor="supplier-new-contact">Contacto</label>
              <input id="supplier-new-contact" {...form.register('contact')} />
            </div>
            <div>
              <label htmlFor="supplier-new-address">Dirección</label>
              <input id="supplier-new-address" {...form.register('address')} />
            </div>
            <div>
              <label htmlFor="supplier-new-notes">Notas internas</label>
              <input id="supplier-new-notes" {...form.register('notes')} />
            </div>
          </div>
          <button type="submit" disabled={busy}>{busy ? 'Creando…' : 'Crear proveedor'}</button>
        </form>
      </section> : null}

      <Metrics strip label="Resumen de proveedores" items={[
        { label: 'Proveedores activos', tone: 'primary', value: count('ACTIVE') },
        { label: 'Proveedores inactivos', value: count('INACTIVE') }]} />

      <section className={ui.tableCard} aria-label="Listado de proveedores">
        <div className={ui.toolbar}>
          <SearchField id="supplier-filter" label="Buscar proveedores" placeholder="Buscar por nombre, CUIT o contacto"
            value={query} onChange={setQuery} />
          <span className={ui.spacer} />
          <Choices label="Filtrar proveedores" value={filter} onChange={setFilter} options={[
            { value: 'ACTIVE', label: 'Activos' }, { value: 'INACTIVE', label: 'Inactivos' }]} />
        </div>
        {visible.length === 0 ? <div className={ui.empty}>
          <p>{suppliers.length === 0 ? 'Todavía no cargaste proveedores.' : 'No se encontraron proveedores con estos filtros.'}</p>
          {suppliers.length > 0 && (query || filter) ? <button type="button" className={ui.secondary}
            onClick={() => { setQuery(''); setFilter(null); }}>Ver todos los proveedores</button> : null}
        </div> : <table className={ui.table}>
          <caption>Proveedores</caption>
          <thead><tr>
            <th scope="col">Proveedor</th><th scope="col">CUIT</th><th scope="col">Contacto</th><th scope="col">Dirección</th>
            {canManage ? <th scope="col"><span className={ui.hidden}>Acciones</span></th> : null}
          </tr></thead>
          <tbody>{visible.map(supplier => <SupplierRow key={supplier.id} organizationId={organizationId} supplier={supplier}
            canManage={canManage} onReload={onReload} onEdit={onEdit} onChangeStatus={onChangeStatus} onDelete={onDelete} />)}</tbody>
        </table>}
        <div className={ui.footer}><p role="status">{visible.length} {visible.length === 1 ? 'proveedor' : 'proveedores'}</p></div>
      </section>
    </section>
  );
}

function SupplierRow({
  organizationId,
  supplier,
  canManage,
  onReload,
  onEdit,
  onChangeStatus,
  onDelete,
}: {
  organizationId: string;
  supplier: ManagedSupplier;
  canManage: boolean;
  onReload: () => void;
  onEdit: typeof editSupplier;
  onChangeStatus: typeof changeSupplierStatus;
  onDelete: typeof deleteSupplier;
}) {
  const [mode, setMode] = useState<'closed' | 'edit' | 'delete'>('closed');
  const [error, setError] = useState<ApiProblemError | null>(null);
  const [busy, setBusy] = useState(false);
  const regionId = `supplier-panel-${supplier.id}`;

  async function run(operation: () => Promise<unknown>) {
    setError(null);
    setBusy(true);
    try {
      await operation();
      setMode('closed');
      onReload();
    } catch (cause) {
      setError(explainSupplierError(cause));
    } finally {
      setBusy(false);
    }
  }
  const open = (next: typeof mode) => { setError(null); setMode(next); };

  return <>
    <tr data-muted={supplier.status === 'INACTIVE'}>
      <th scope="row"><span className={ui.identity}><InitialsAvatar name={supplier.name} /><span>
        <strong>{supplier.name}</strong>{supplier.status === 'INACTIVE' ? <> <Pill>Inactivo</Pill></> : null}
      </span></span></th>
      <td data-label="CUIT" className={ui.noWrap}>{supplier.taxId ?? '—'}</td>
      <td data-label="Contacto">{supplier.contact ?? '—'}</td>
      <td data-label="Dirección">{supplier.address ?? '—'}</td>
      {canManage ? <td className={ui.actions}><div>
        <button type="button" className={ui.iconButton} aria-label={`Editar ${supplier.name}`} aria-expanded={mode === 'edit'}
          aria-controls={regionId} onClick={() => open(mode === 'edit' ? 'closed' : 'edit')}><NavIcon name="pencil" /></button>
        <RowMenu label={`Más acciones de ${supplier.name}`}>
          <button type="button" disabled={busy} onClick={() => void run(() => onChangeStatus(organizationId, supplier.id, supplier.version,
            supplier.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE'))}>
            <EntityAction label={supplier.status === 'ACTIVE' ? 'Desactivar' : 'Activar'} name={supplier.name} /></button>
          <button type="button" data-danger="true" onClick={() => open('delete')}><EntityAction label="Eliminar" name={supplier.name} /></button>
        </RowMenu>
      </div></td> : null}
    </tr>
    {mode !== 'closed' || error ? <tr className={ui.expanded}><td colSpan={canManage ? 5 : 4}>
      <div id={regionId} className={styles.page}>
        <ErrorSummary error={error} />
        {mode === 'edit' ? <SupplierEditForm supplier={supplier} busy={busy} onCancel={() => open('closed')}
          onSave={values => run(() => onEdit(organizationId, supplier.id, supplier.version, supplierInput(values)))} /> : null}
        {mode === 'delete' ? <div role="region" aria-label={`Confirmar eliminación de ${supplier.name}`}>
          <p>¿Confirmás eliminar definitivamente {supplier.name}?</p>
          <p>Solo se puede eliminar si no posee historial de compras o recepción previo. En caso contrario, se debe desactivar.</p>
          <div className={styles.actions}>
            <button type="button" onClick={() => void run(() => onDelete(organizationId, supplier.id, supplier.version))} disabled={busy}>
              <EntityAction label="Confirmar eliminación" name={`de ${supplier.name}`} />
            </button>
            <button type="button" onClick={() => open('closed')} disabled={busy}>Cancelar</button>
          </div>
        </div> : null}
      </div>
    </td></tr> : null}
  </>;
}

function SupplierEditForm({ supplier, busy, onSave, onCancel }: {
  supplier: ManagedSupplier; busy: boolean; onSave: (values: FormValues) => Promise<void>; onCancel: () => void;
}) {
  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      name: supplier.name,
      taxId: supplier.taxId ?? '',
      contact: supplier.contact ?? '',
      address: supplier.address ?? '',
      notes: supplier.notes ?? '',
    },
  });
  return <form className={styles.page} onSubmit={form.handleSubmit(onSave)} noValidate>
    <div className={styles.fields}>
      <div>
        <label htmlFor={`supplier-edit-name-${supplier.id}`}>Nombre de {supplier.name}</label>
        <input id={`supplier-edit-name-${supplier.id}`} aria-invalid={!!form.formState.errors.name} {...form.register('name')} />
        {form.formState.errors.name ? <p role="alert">Ingresá un nombre válido.</p> : null}
      </div>
      <div>
        <label htmlFor={`supplier-edit-taxid-${supplier.id}`}>CUIT/Identificación tributaria</label>
        <input id={`supplier-edit-taxid-${supplier.id}`} {...form.register('taxId')} />
      </div>
      <div>
        <label htmlFor={`supplier-edit-contact-${supplier.id}`}>Contacto</label>
        <input id={`supplier-edit-contact-${supplier.id}`} {...form.register('contact')} />
      </div>
      <div>
        <label htmlFor={`supplier-edit-address-${supplier.id}`}>Dirección</label>
        <input id={`supplier-edit-address-${supplier.id}`} {...form.register('address')} />
      </div>
      <div>
        <label htmlFor={`supplier-edit-notes-${supplier.id}`}>Notas internas</label>
        <input id={`supplier-edit-notes-${supplier.id}`} {...form.register('notes')} />
      </div>
    </div>
    <div className={styles.actions}>
      <button type="submit" disabled={busy}><EntityAction label="Guardar cambios" name={`de ${supplier.name}`} /></button>
      <button type="button" disabled={busy} onClick={onCancel}>Cancelar</button>
    </div>
  </form>;
}
