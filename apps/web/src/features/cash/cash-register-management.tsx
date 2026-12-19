'use client';

import { useEffect, useRef, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { z } from 'zod';

import { ConfirmQuestion } from '../../components/confirm-action';
import { ErrorSummary } from '../../components/error-summary';
import { NavIcon } from '../../components/nav-icons';
import { CreateButton, FilterSelect, PageHeader, Pill, RowMenu, sectionStyles as ui } from '../../components/section/section';
import { ApiClient, ApiProblemError } from '../../lib/api/client';
import styles from '../identity/management.module.css';
import { EntityAction } from '../../components/entity-action';

export interface ManagedCashRegister {
  readonly id: string;
  readonly branchId: string;
  readonly name: string;
  readonly status: 'ACTIVE' | 'INACTIVE';
  readonly version: number;
}

const registerSchema = z.object({
  id: z.string(),
  branchId: z.string(),
  name: z.string(),
  status: z.enum(['ACTIVE', 'INACTIVE']),
  version: z.number().int().positive(),
});

const listResponseSchema = z.object({
  cashRegisters: z.array(registerSchema),
});

const nameSchema = z.object({
  name: z.string().trim().min(1, 'El nombre es obligatorio.').max(255),
});

type NameValues = z.infer<typeof nameSchema>;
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

export async function loadCashRegisters(organizationId: string, branchId: string): Promise<ManagedCashRegister[]> {
  const result = await client.request(`/branches/${encodeURIComponent(branchId)}/cash-registers`, {
    method: 'GET',
    organizationId,
    parse: (value) => listResponseSchema.parse(value),
  });
  return result?.cashRegisters ?? [];
}

export async function createCashRegister(
  organizationId: string,
  branchId: string,
  name: string,
): Promise<ManagedCashRegister> {
  const result = await client.request(`/branches/${encodeURIComponent(branchId)}/cash-registers`, {
    method: 'POST',
    organizationId,
    csrfToken: await csrfToken(),
    idempotencyKey: crypto.randomUUID(),
    body: { name },
    parse: (value) => registerSchema.parse(value),
  });
  if (!result) throw new Error('Empty cash register response');
  return result;
}

export const mainRegisterName = 'Caja principal';

/** First shift of a shop without registers. The unique name makes a lost response safe to retry. */
export async function ensureMainRegister(organizationId: string, branchId: string): Promise<string> {
  try { return (await createCashRegister(organizationId, branchId, mainRegisterName)).id; }
  catch (cause) {
    if (!(cause instanceof ApiProblemError) || cause.code !== 'CASH_REGISTER_NAME_CONFLICT') throw cause;
    const existing = (await loadCashRegisters(organizationId, branchId))
      .find(register => register.status === 'ACTIVE' && register.name === mainRegisterName);
    if (!existing) throw cause;
    return existing.id;
  }
}

export async function renameCashRegister(
  organizationId: string,
  branchId: string,
  registerId: string,
  version: number,
  name: string,
): Promise<ManagedCashRegister> {
  const result = await client.request(`/branches/${encodeURIComponent(branchId)}/cash-registers/${encodeURIComponent(registerId)}`, {
    method: 'PATCH',
    organizationId,
    csrfToken: await csrfToken(),
    idempotencyKey: crypto.randomUUID(),
    ifMatch: String(version),
    body: { name },
    parse: (value) => registerSchema.parse(value),
  });
  if (!result) throw new Error('Empty cash register response');
  return result;
}

export async function deactivateCashRegister(
  organizationId: string,
  branchId: string,
  registerId: string,
  version: number,
): Promise<ManagedCashRegister> {
  const result = await client.request(`/branches/${encodeURIComponent(branchId)}/cash-registers/${encodeURIComponent(registerId)}/deactivate`, {
    method: 'PATCH',
    organizationId,
    csrfToken: await csrfToken(),
    idempotencyKey: crypto.randomUUID(),
    ifMatch: String(version),
    parse: (value) => registerSchema.parse(value),
  });
  if (!result) throw new Error('Empty cash register response');
  return result;
}

export function explainCashRegisterError(cause: unknown): ApiProblemError {
  if (cause instanceof ApiProblemError || (typeof cause === 'object' && cause !== null && 'code' in cause)) {
    const errorObj = cause as { code: string; status?: number; message?: string; traceId?: string };
    const code = errorObj.code;
    const status = errorObj.status ?? 409;
    let message = errorObj.message ?? 'Operación no permitida.';

    if (code === 'CASH_REGISTER_NAME_CONFLICT') {
      message = 'Ya existe una caja con ese nombre en la sucursal.';
    } else if (code === 'CASH_REGISTER_VERSION_CONFLICT') {
      message = 'La caja cambió desde que la cargaste. Volvé a cargar para ver los cambios actuales.';
    } else if (code === 'CASH_REGISTER_BRANCH_FORBIDDEN') {
      message = 'No tenés permisos para administrar cajas en esta sucursal.';
    } else if (code === 'CASH_REGISTER_MANAGEMENT_FORBIDDEN') {
      message = 'Solo los roles OWNER y ADMIN pueden administrar cajas.';
    } else if (code === 'CASH_REGISTER_NAME_INVALID') {
      message = 'El nombre de la caja es obligatorio.';
    }
    return new ApiProblemError({ status, code, message, traceId: errorObj.traceId });
  }
  return new ApiProblemError({ status: 0, code: 'REQUEST_FAILED', message: 'No pudimos completar la operación. Intentá nuevamente.' });
}

export function CashRegisterManagement({
  organizationId,
  role,
  branches,
  selectedBranchId,
  cashRegisters,
  onReload,
  onBranchChange,
  onCreate = createCashRegister,
  onRename = renameCashRegister,
  onDeactivate = deactivateCashRegister,
}: {
  organizationId: string;
  role: Role;
  branches: Array<{ id: string; name: string }>;
  selectedBranchId?: string;
  cashRegisters: ManagedCashRegister[];
  onReload: () => void;
  onBranchChange?: (branchId: string) => void;
  onCreate?: typeof createCashRegister;
  onRename?: typeof renameCashRegister;
  onDeactivate?: typeof deactivateCashRegister;
}) {
  const [activeBranchId, setActiveBranchId] = useState<string>(selectedBranchId ?? branches[0]?.id ?? '');
  const [error, setError] = useState<ApiProblemError | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (selectedBranchId) {
      setActiveBranchId(selectedBranchId);
    }
  }, [selectedBranchId]);

  const canManage = role === 'OWNER' || role === 'ADMIN';
  const branchRegisters = cashRegisters.filter((r) => r.branchId === activeBranchId);
  const [creating, setCreating] = useState(canManage && branchRegisters.length === 0);

  const form = useForm<NameValues>({
    resolver: zodResolver(nameSchema),
    defaultValues: { name: '' },
  });

  async function submitCreate(values: NameValues) {
    if (!activeBranchId) return;
    setError(null);
    setMessage('');
    setBusy(true);
    try {
      await onCreate(organizationId, activeBranchId, values.name.trim());
      form.reset();
      setCreating(false);
      setMessage('Caja creada con éxito.');
      onReload();
    } catch (cause) {
      setError(explainCashRegisterError(cause));
    } finally {
      setBusy(false);
    }
  }


  return (
    <section className={ui.page} aria-labelledby="cash-registers-heading">
      <PageHeader id="cash-registers-heading" title="Cajas registradoras" subtitle="Los puestos donde cobrás en cada sucursal.">
        {canManage && activeBranchId ? <CreateButton label="Nueva caja" open={creating} controls="register-create"
          onClick={() => setCreating(!creating)} /> : null}
      </PageHeader>
      <ErrorSummary error={error} />
      {message ? <p role="status" className={ui.status}>{message}</p> : null}

      {creating && activeBranchId ? <form id="register-create" className={`${styles.page} ${ui.card} ${ui.padded} ${ui.formCard}`}
        onSubmit={form.handleSubmit(submitCreate)} noValidate>
        <h2>Datos de la caja nueva</h2>
        <div className={styles.fields}>
          <div>
            <label htmlFor="register-new-name">Nombre de la caja nueva</label>
            <input id="register-new-name" aria-invalid={!!form.formState.errors.name} {...form.register('name')} />
            {form.formState.errors.name ? <p role="alert">{form.formState.errors.name.message}</p> : null}
          </div>
        </div>
        <button type="submit" disabled={busy}>{busy ? 'Creando…' : 'Crear caja'}</button>
      </form> : null}

      <section className={ui.tableCard} aria-label="Listado de cajas">
        {branches.length > 1 ? <div className={ui.toolbar}>
          <FilterSelect id="branch-select" label="Sucursal activa" value={activeBranchId} options={branches.map((b) => ({ value: b.id, label: b.name }))}
            onChange={(value) => { setActiveBranchId(value); onBranchChange?.(value); }} />
        </div> : null}
        {branchRegisters.length === 0 ? <div className={ui.empty}><p>No hay cajas configuradas en esta sucursal.</p></div> : <table className={ui.table}>
          <caption>Listado de cajas</caption>
          <thead><tr><th scope="col">Caja</th><th scope="col">Estado</th>
            {canManage ? <th scope="col"><span className={ui.hidden}>Acciones</span></th> : null}</tr></thead>
          <tbody>{branchRegisters.map((register) => <CashRegisterRow key={`${register.id}:${register.version}`} organizationId={organizationId} branchId={activeBranchId}
            register={register} canManage={canManage} onReload={onReload} onRename={onRename} onDeactivate={onDeactivate} />)}</tbody>
        </table>}
        <div className={ui.footer}><p>{branchRegisters.length} {branchRegisters.length === 1 ? 'caja' : 'cajas'}</p></div>
      </section>
    </section>
  );
}

function CashRegisterRow({ organizationId, branchId, register, canManage, onReload, onRename, onDeactivate }: {
  organizationId: string;
  branchId: string;
  register: ManagedCashRegister;
  canManage: boolean;
  onReload: () => void;
  onRename: typeof renameCashRegister;
  onDeactivate: typeof deactivateCashRegister;
}) {
  const [mode, setMode] = useState<'closed' | 'rename' | 'deactivate'>('closed');
  const [error, setError] = useState<ApiProblemError | null>(null);
  const [busy, setBusy] = useState(false);
  const rename = useRef<HTMLButtonElement>(null);
  const panelId = `register-panel-${register.id}`;
  const active = register.status === 'ACTIVE';

  const renameForm = useForm<NameValues>({
    resolver: zodResolver(nameSchema),
    defaultValues: { name: register.name },
  });

  async function run(operation: () => Promise<unknown>) {
    setError(null);
    setBusy(true);
    try {
      await operation();
      setMode('closed');
      onReload();
    } catch (cause) {
      setError(explainCashRegisterError(cause));
    } finally {
      setBusy(false);
    }
  }
  const open = (next: typeof mode) => { setError(null); renameForm.reset({ name: register.name }); setMode(next); };
  const close = () => { open('closed'); rename.current?.focus(); };

  return <>
    <tr data-muted={!active}>
      <th scope="row"><strong>{register.name}</strong></th>
      <td data-label="Estado"><Pill tone={active ? 'success' : 'neutral'}>{active ? 'Activa' : 'Inactiva'}</Pill></td>
      {canManage ? <td className={ui.actions}><div>
        <button ref={rename} type="button" className={ui.iconButton} aria-label={`Renombrar ${register.name}`} aria-expanded={mode === 'rename'}
          aria-controls={panelId} onClick={() => open(mode === 'rename' ? 'closed' : 'rename')}><NavIcon name="pencil" /></button>
        {active ? <RowMenu label={`Más acciones de ${register.name}`}>
          <button type="button" data-danger="true" onClick={() => open('deactivate')}><EntityAction label="Desactivar" name={register.name} /></button>
        </RowMenu> : null}
      </div></td> : null}
    </tr>
    {mode !== 'closed' || error ? <tr className={ui.expanded}><td colSpan={canManage ? 3 : 2}><div id={panelId} className={styles.page}>
      <ErrorSummary error={error} />
      {mode === 'rename' ? <form className={styles.page} noValidate
        onSubmit={renameForm.handleSubmit((values) => run(() => onRename(organizationId, branchId, register.id, register.version, values.name.trim())))}>
        <div className={styles.fields}>
          <div>
            <label htmlFor={`register-rename-${register.id}`}>Nombre nuevo de {register.name}</label>
            <input id={`register-rename-${register.id}`} autoFocus aria-invalid={!!renameForm.formState.errors.name} {...renameForm.register('name')} />
            {renameForm.formState.errors.name ? <p role="alert">Ingresá un nombre válido.</p> : null}
          </div>
        </div>
        <div className={styles.actions}>
          <button type="submit" disabled={busy}><EntityAction label="Guardar nombre" name={`de ${register.name}`} /></button>
          <button type="button" disabled={busy} onClick={close}>Cancelar</button>
        </div>
      </form> : null}
      {mode === 'deactivate' ? <ConfirmQuestion title={`¿Desactivar ${register.name}?`} confirmLabel="Sí, desactivar la caja" busy={busy} onBack={close}
        onConfirm={() => void run(() => onDeactivate(organizationId, branchId, register.id, register.version))}>
        <p>No se van a poder abrir turnos nuevos en esta caja. Su historial se conserva.</p></ConfirmQuestion> : null}
    </div></td></tr> : null}
  </>;
}
