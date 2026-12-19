'use client';

import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { subtractMoney, sumMoney } from '@uconext/shared';

import { ErrorSummary } from '../../components/error-summary';
import { ApiClient, ApiProblemError } from '../../lib/api/client';
import styles from '../identity/management.module.css';
import { CustomerAccountPanel } from './customer-account-panel';
import { EntityAction } from '../../components/entity-action';
import { Choices, CreateButton, InitialsAvatar, Metrics, PageHeader, Pill, RowMenu, SearchField, sectionStyles as ui } from '../../components/section/section';
import { UsageBar, usagePercent } from '../../components/section/usage-bar';
import { formatMoney } from '../../lib/format';

export interface ManagedCustomer {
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
  readonly balance?: string | undefined;
  readonly creditLimit?: string | undefined;
  readonly currency?: string | undefined;
}

const customerSchema = z.object({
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
  balance: z.string().optional(), creditLimit: z.string().optional(), currency: z.string().optional(),
});

const listResponseSchema = z.object({
  items: z.array(customerSchema),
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

export async function loadCustomers(organizationId: string, search?: string): Promise<ManagedCustomer[]> {
  const items: ManagedCustomer[] = []; const cursors = new Set<string>(); let cursor: string | null = null;
  do {
    const query = new URLSearchParams({ limit: '100' }); if (search) query.set('search', search); if (cursor) query.set('cursor', cursor);
    const result = await client.request(`/customers?${query}`, { method: 'GET', organizationId, parse: value => listResponseSchema.parse(value) });
    if (!result) throw new Error('Customers unavailable');
    items.push(...result.items); cursor = result.nextCursor;
    if (cursor) { if (cursors.has(cursor) || cursors.size >= 200) throw new Error('Customer pagination unavailable'); cursors.add(cursor); }
  } while (cursor);
  return items;
}

export async function createCustomer(
  organizationId: string,
  input: { name: string; taxId?: string | null; contact?: string | null; address?: string | null; notes?: string | null },
): Promise<ManagedCustomer> {
  const result = await client.request('/customers', {
    method: 'POST',
    organizationId,
    csrfToken: await csrfToken(),
    idempotencyKey: crypto.randomUUID(),
    body: input,
    parse: (value) => customerSchema.parse(value),
  });
  if (!result) throw new Error('Empty customer response');
  return result;
}

export async function editCustomer(
  organizationId: string,
  id: string,
  version: number,
  input: { name?: string; taxId?: string | null; contact?: string | null; address?: string | null; notes?: string | null },
): Promise<ManagedCustomer> {
  const result = await client.request(`/customers/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    organizationId,
    csrfToken: await csrfToken(),
    idempotencyKey: crypto.randomUUID(),
    ifMatch: String(version),
    body: input,
    parse: (value) => customerSchema.parse(value),
  });
  if (!result) throw new Error('Empty customer response');
  return result;
}

export async function changeCustomerStatus(
  organizationId: string,
  id: string,
  version: number,
  status: 'ACTIVE' | 'INACTIVE',
): Promise<ManagedCustomer> {
  const result = await client.request(`/customers/${encodeURIComponent(id)}/status`, {
    method: 'PATCH',
    organizationId,
    csrfToken: await csrfToken(),
    idempotencyKey: crypto.randomUUID(),
    ifMatch: String(version),
    body: { status },
    parse: (value) => customerSchema.parse(value),
  });
  if (!result) throw new Error('Empty customer status response');
  return result;
}

export async function deleteCustomer(
  organizationId: string,
  id: string,
  version: number,
): Promise<{ id: string; deleted: true }> {
  const result = await client.request(`/customers/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    organizationId,
    csrfToken: await csrfToken(),
    idempotencyKey: crypto.randomUUID(),
    ifMatch: String(version),
    parse: (value) => z.object({ id: z.string(), deleted: z.literal(true) }).parse(value),
  });
  if (!result) throw new Error('Empty delete customer response');
  return result;
}

export function explainCustomerError(cause: unknown): ApiProblemError {
  if (cause instanceof ApiProblemError || (typeof cause === 'object' && cause !== null && 'code' in cause)) {
    const errorObj = cause as { code: string; status?: number; message?: string; traceId?: string };
    const code = errorObj.code;
    const status = errorObj.status ?? 409;
    let message = errorObj.message ?? 'Operación no permitida.';

    if (code === 'CUSTOMER_DELETE_BLOCKED_BY_HISTORY') {
      message = 'El cliente posee referencias históricas y solo puede desactivarse.';
    } else if (code === 'CUSTOMER_NAME_CONFLICT') {
      message = 'Ya existe un cliente con ese nombre en la organización.';
    } else if (code === 'CUSTOMER_TAX_ID_CONFLICT') {
      message = 'Ya existe un cliente con esa identificación tributaria en la organización.';
    } else if (code === 'VERSION_CONFLICT') {
      message = 'El cliente cambió desde que lo cargaste. Volvé a cargar antes de guardar.';
    } else if (code === 'CUSTOMER_CREATE_FORBIDDEN' || code === 'CUSTOMER_UPDATE_FORBIDDEN' || code === 'CUSTOMER_STATUS_FORBIDDEN' || code === 'CUSTOMER_DELETE_FORBIDDEN') {
      message = 'Tu rol no tiene permisos para realizar esta acción sobre clientes.';
    }
    return new ApiProblemError({ status, code, message, traceId: errorObj.traceId });
  }
  return new ApiProblemError({ status: 0, code: 'REQUEST_FAILED', message: 'No pudimos completar la operación. Intentá nuevamente.' });
}

type Filter = 'ACTIVE' | 'DEBT' | 'CLEAR' | 'INACTIVE';
const hasDebt = (customer: ManagedCustomer) => customer.balance !== undefined && !/^(-|0\.00$)/.test(customer.balance);
const filters: Record<Filter, (customer: ManagedCustomer) => boolean> = {
  ACTIVE: customer => customer.status === 'ACTIVE',
  DEBT: hasDebt,
  CLEAR: customer => customer.status === 'ACTIVE' && !hasDebt(customer),
  INACTIVE: customer => customer.status === 'INACTIVE',
};
const normalize = (text: string) => text.trim().toLocaleLowerCase('es').normalize('NFD').replace(/\p{M}/gu, '');

export function CustomerManagement({
  organizationId,
  branchId,
  role,
  customers,
  onReload,
  onCreate = createCustomer,
  onEdit = editCustomer,
  onChangeStatus = changeCustomerStatus,
  onDelete = deleteCustomer,
}: {
  organizationId: string;
  branchId?: string | undefined;
  role: Role;
  customers: ManagedCustomer[];
  onReload: () => void;
  onCreate?: typeof createCustomer;
  onEdit?: typeof editCustomer;
  onChangeStatus?: typeof changeCustomerStatus;
  onDelete?: typeof deleteCustomer;
}) {
  const [error, setError] = useState<ApiProblemError | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter | null>('ACTIVE');

  const canCreate = role !== 'EMPLOYEE';
  const canManage = role === 'OWNER' || role === 'ADMIN';
  const [creating, setCreating] = useState(canCreate && customers.length === 0);

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: { name: '', taxId: '', contact: '', address: '', notes: '' },
  });

  async function submitCreate(values: FormValues) {
    setError(null);
    setMessage('');
    setBusy(true);
    try {
      await onCreate(organizationId, customerInput(values));
      form.reset();
      setCreating(false);
      setMessage('Cliente creado con éxito.');
      onReload();
    } catch (cause) {
      setError(explainCustomerError(cause));
    } finally {
      setBusy(false);
    }
  }

  // Balances are absent when the API does not share them with this role.
  const currency = customers.find(customer => customer.currency)?.currency;
  const showAccounts = customers.some(customer => customer.balance !== undefined) && currency !== undefined;
  const needle = normalize(query);
  const visible = customers.filter(customer => (!filter || filters[filter](customer))
    && [customer.name, customer.taxId].some(value => value !== null && normalize(value).includes(needle)));

  return (
    <section className={ui.page} aria-labelledby="customers-heading">
      <PageHeader id="customers-heading" title="Clientes">
        {canCreate ? <CreateButton label="Nuevo cliente" open={creating} controls="customer-create"
          onClick={() => setCreating(!creating)} /> : null}
      </PageHeader>
      <ErrorSummary error={error} />
      {message ? <p role="status" className={ui.status}>{message}</p> : null}

      {creating ? <section id="customer-create" className={`${ui.card} ${ui.padded}`} aria-labelledby="customer-create-heading">
        <h2 id="customer-create-heading">Datos del cliente nuevo</h2>
        <form className={styles.page} onSubmit={form.handleSubmit(submitCreate)} noValidate>
          <div className={styles.fields}>
            <div>
              <label htmlFor="customer-new-name">Nombre del cliente nuevo</label>
              <input id="customer-new-name" aria-invalid={!!form.formState.errors.name} {...form.register('name')} />
              {form.formState.errors.name ? <p role="alert">{form.formState.errors.name.message}</p> : null}
            </div>
            <div>
              <label htmlFor="customer-new-taxid">CUIT/Identificación tributaria opcional</label>
              <input id="customer-new-taxid" {...form.register('taxId')} />
            </div>
            <div>
              <label htmlFor="customer-new-contact">Contacto</label>
              <input id="customer-new-contact" {...form.register('contact')} />
            </div>
            <div>
              <label htmlFor="customer-new-address">Dirección</label>
              <input id="customer-new-address" {...form.register('address')} />
            </div>
            <div>
              <label htmlFor="customer-new-notes">Notas internas</label>
              <input id="customer-new-notes" {...form.register('notes')} />
            </div>
          </div>
          <button type="submit" disabled={busy}>{busy ? 'Creando…' : 'Crear cliente'}</button>
        </form>
      </section> : null}

      <Metrics strip label="Resumen de clientes" items={[
        ...(showAccounts ? [
          { label: 'Total por cobrar', tone: 'primary' as const, value: formatMoney(sumMoney(customers.map(customer => customer.balance ?? '0.00')), currency) },
          { label: 'Clientes con deuda', value: customers.filter(hasDebt).length }] : []),
        { label: 'Clientes activos', value: customers.filter(filters.ACTIVE).length }]} />

      <section className={ui.tableCard} aria-label="Listado de clientes">
        <div className={ui.toolbar}>
          <SearchField id="customer-filter" label="Buscar clientes" placeholder="Buscar por nombre o identificación"
            value={query} onChange={setQuery} />
          <span className={ui.spacer} />
          <Choices label="Filtrar clientes" value={filter} onChange={setFilter} options={[
            { value: 'ACTIVE', label: 'Activos' },
            ...(showAccounts ? [{ value: 'DEBT' as const, label: 'Con deuda' }, { value: 'CLEAR' as const, label: 'Al día' }] : []),
            { value: 'INACTIVE', label: 'Inactivos' }]} />
        </div>
        {visible.length === 0 ? <div className={ui.empty}>
          <p>{customers.length === 0 ? 'Todavía no cargaste clientes.' : 'No se encontraron clientes con estos filtros.'}</p>
          {customers.length > 0 && (query || filter) ? <button type="button" className={ui.secondary}
            onClick={() => { setQuery(''); setFilter(null); }}>Ver todos los clientes</button> : null}
        </div> : <table className={ui.table}>
          <caption>Clientes</caption>
          <thead><tr>
            <th scope="col">Cliente</th>
            {showAccounts ? <><th scope="col" className={ui.number}>Deuda</th><th scope="col" className={ui.number}>Tope de fiado</th>
              <th scope="col" className={ui.number}>Disponible</th></> : null}
            {canCreate ? <th scope="col" className={ui.number}>Cuenta</th> : null}
          </tr></thead>
          <tbody>{visible.map(customer => <CustomerRow key={customer.id} organizationId={organizationId} branchId={branchId}
            role={role} customer={customer} showAccounts={showAccounts} canEdit={canCreate} canManage={canManage}
            onReload={onReload} onEdit={onEdit} onChangeStatus={onChangeStatus} onDelete={onDelete} />)}</tbody>
        </table>}
        <div className={ui.footer}><p role="status">{visible.length} {visible.length === 1 ? 'cliente' : 'clientes'}</p></div>
      </section>
    </section>
  );
}

function customerInput(values: FormValues) {
  return {
    name: values.name.trim(),
    taxId: values.taxId.trim() || null,
    contact: values.contact.trim() || null,
    address: values.address.trim() || null,
    notes: values.notes.trim() || null,
  };
}

function AccountCells({ customer }: { customer: ManagedCustomer }) {
  const { balance, creditLimit, currency } = customer;
  const available = balance !== undefined && creditLimit !== undefined ? subtractMoney(creditLimit, balance) : undefined;
  const exhausted = available !== undefined && /^(-|0\.00$)/.test(available);
  return <>
    <td data-label="Deuda" className={ui.number}>{balance === undefined ? '—' : hasDebt(customer)
      ? <span className={ui.strong}>{formatMoney(balance, currency)}</span> : <span className={ui.positive}>Al día</span>}</td>
    <td data-label="Tope de fiado" className={ui.number}>{creditLimit === undefined ? '—' : formatMoney(creditLimit, currency)}</td>
    <td data-label="Disponible" className={ui.number}>{available === undefined || balance === undefined || creditLimit === undefined ? '—' : <span>
      {exhausted ? <span className={hasDebt(customer) ? ui.negative : undefined}>Sin cupo</span> : formatMoney(available, currency)}
      {creditLimit === '0.00' && !hasDebt(customer) ? null : <UsageBar percent={usagePercent(balance, creditLimit)} />}
    </span>}</td>
  </>;
}

function CustomerRow({
  organizationId,
  branchId,
  role,
  customer,
  showAccounts,
  canEdit,
  canManage,
  onReload,
  onEdit,
  onChangeStatus,
  onDelete,
}: {
  organizationId: string;
  branchId: string | undefined;
  role: Role;
  customer: ManagedCustomer;
  showAccounts: boolean;
  canEdit: boolean;
  canManage: boolean;
  onReload: () => void;
  onEdit: typeof editCustomer;
  onChangeStatus: typeof changeCustomerStatus;
  onDelete: typeof deleteCustomer;
}) {
  const [mode, setMode] = useState<'closed' | 'account' | 'edit' | 'delete'>('closed');
  const [error, setError] = useState<ApiProblemError | null>(null);
  const [busy, setBusy] = useState(false);
  const regionId = `customer-panel-${customer.id}`;
  const details = [customer.taxId, customer.contact, customer.address].filter(Boolean).join(' · ');

  async function run(operation: () => Promise<unknown>) {
    setError(null);
    setBusy(true);
    try {
      await operation();
      setMode('closed');
      onReload();
    } catch (cause) {
      setError(explainCustomerError(cause));
    } finally {
      setBusy(false);
    }
  }
  const open = (next: typeof mode) => { setError(null); setMode(next); };

  return <>
    <tr data-muted={customer.status === 'INACTIVE'}>
      <th scope="row"><span className={ui.identity}><InitialsAvatar name={customer.name} /><span>
        <strong>{customer.name}</strong>{customer.status === 'INACTIVE' ? <> <Pill>Inactivo</Pill></> : null}
        {details ? <span className={ui.sub}>{details}</span> : null}
      </span></span></th>
      {showAccounts ? <AccountCells customer={customer} /> : null}
      {canEdit ? <td className={ui.actions}><div>
        {branchId ? <button type="button" className={ui.secondary} aria-expanded={mode === 'account'} aria-controls={regionId}
          onClick={() => open(mode === 'account' ? 'closed' : 'account')}>
          <EntityAction label={mode === 'account' ? 'Ocultar fiado' : 'Ver fiado'} name={`de ${customer.name}`} /></button> : null}
        <RowMenu label={`Más acciones de ${customer.name}`}>
          <button type="button" onClick={() => open('edit')}><EntityAction label="Editar" name={customer.name} /></button>
          {canManage ? <>
            <button type="button" disabled={busy} onClick={() => void run(() => onChangeStatus(organizationId, customer.id, customer.version,
              customer.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE'))}>
              <EntityAction label={customer.status === 'ACTIVE' ? 'Desactivar' : 'Activar'} name={customer.name} /></button>
            <button type="button" data-danger="true" onClick={() => open('delete')}><EntityAction label="Eliminar" name={customer.name} /></button>
          </> : null}
        </RowMenu>
      </div></td> : null}
    </tr>
    {mode !== 'closed' || error ? <tr className={ui.expanded}><td colSpan={1 + (showAccounts ? 3 : 0) + (canEdit ? 1 : 0)}>
      <div id={regionId} className={styles.page}>
        <ErrorSummary error={error} />
        {mode === 'account' && branchId ? <CustomerAccountPanel key={`${organizationId}:${branchId}:${role}:${customer.id}`}
          organizationId={organizationId} branchId={branchId} customerId={customer.id} customerName={customer.name}
          role={role} onReload={onReload} /> : null}
        {mode === 'edit' ? <CustomerEditForm customer={customer} busy={busy} onCancel={() => open('closed')}
          onSave={values => run(() => onEdit(organizationId, customer.id, customer.version, customerInput(values)))} /> : null}
        {mode === 'delete' ? <div role="region" aria-label={`Confirmar eliminación de ${customer.name}`}>
          <p>¿Confirmás eliminar definitivamente {customer.name}?</p>
          <p>Solo se puede eliminar si no posee historial comercial previo. En caso contrario, se debe desactivar.</p>
          <div className={styles.actions}>
            <button type="button" onClick={() => void run(() => onDelete(organizationId, customer.id, customer.version))} disabled={busy}>
              <EntityAction label="Confirmar eliminación" name={`de ${customer.name}`} />
            </button>
            <button type="button" onClick={() => open('closed')} disabled={busy}>Cancelar</button>
          </div>
        </div> : null}
      </div>
    </td></tr> : null}
  </>;
}

function CustomerEditForm({ customer, busy, onSave, onCancel }: {
  customer: ManagedCustomer; busy: boolean; onSave: (values: FormValues) => Promise<void>; onCancel: () => void;
}) {
  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      name: customer.name,
      taxId: customer.taxId ?? '',
      contact: customer.contact ?? '',
      address: customer.address ?? '',
      notes: customer.notes ?? '',
    },
  });
  return <form className={styles.page} onSubmit={form.handleSubmit(onSave)} noValidate>
    <div className={styles.fields}>
      <div>
        <label htmlFor={`customer-edit-name-${customer.id}`}>Nombre de {customer.name}</label>
        <input id={`customer-edit-name-${customer.id}`} aria-invalid={!!form.formState.errors.name} {...form.register('name')} />
        {form.formState.errors.name ? <p role="alert">Ingresá un nombre válido.</p> : null}
      </div>
      <div>
        <label htmlFor={`customer-edit-taxid-${customer.id}`}>CUIT/Identificación tributaria</label>
        <input id={`customer-edit-taxid-${customer.id}`} {...form.register('taxId')} />
      </div>
      <div>
        <label htmlFor={`customer-edit-contact-${customer.id}`}>Contacto</label>
        <input id={`customer-edit-contact-${customer.id}`} {...form.register('contact')} />
      </div>
      <div>
        <label htmlFor={`customer-edit-address-${customer.id}`}>Dirección</label>
        <input id={`customer-edit-address-${customer.id}`} {...form.register('address')} />
      </div>
      <div>
        <label htmlFor={`customer-edit-notes-${customer.id}`}>Notas internas</label>
        <input id={`customer-edit-notes-${customer.id}`} {...form.register('notes')} />
      </div>
    </div>
    <div className={styles.actions}>
      <button type="submit" disabled={busy}><EntityAction label="Guardar cambios" name={`de ${customer.name}`} /></button>
      <button type="button" disabled={busy} onClick={onCancel}>Cancelar</button>
    </div>
  </form>;
}
