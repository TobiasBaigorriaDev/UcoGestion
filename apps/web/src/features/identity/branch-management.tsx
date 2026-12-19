'use client';

import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { z } from 'zod';

import { ErrorSummary } from '../../components/error-summary';
import { CreateButton, PageHeader, sectionStyles as ui } from '../../components/section/section';
import { ApiClient, ApiProblemError } from '../../lib/api/client';
import styles from './management.module.css';
import { BranchRow, loadBranchBlockers, deactivateBranch } from './branch-deactivation';

const branchSchema = z.object({ id: z.string(), name: z.string(), status: z.enum(['ACTIVE', 'INACTIVE']), version: z.number().int() });
const dataSchema = z.object({ actorRole: z.enum(['OWNER', 'ADMIN', 'CASHIER', 'EMPLOYEE']), branches: z.array(branchSchema) });
const createSchema = z.object({ name: z.string().trim().min(1).max(255) });
export type BranchManagementData = z.infer<typeof dataSchema>;
const client = new ApiClient();

export async function loadBranches(organizationId: string): Promise<BranchManagementData> {
  const result = await client.request('/branches', { method: 'GET', organizationId, parse: (value) => dataSchema.parse(value) });
  if (!result) throw new Error('Empty branch response');
  return result;
}
export async function createBranch(organizationId: string, name: string) {
  const csrf = await client.request('/auth/csrf', { method: 'GET', parse: (value) => z.object({ csrfToken: z.string() }).parse(value) });
  if (!csrf) throw new Error('CSRF unavailable');
  const result = await client.request('/branches', { method: 'POST', organizationId, csrfToken: csrf.csrfToken, idempotencyKey: crypto.randomUUID(), body: { name }, parse: (value) => branchSchema.parse(value) });
  if (!result) throw new Error('Empty branch response');
  return result;
}

export function BranchManagement({ organizationId, data, onCreate = createBranch, onReload, onBlockers = loadBranchBlockers, onDeactivate = deactivateBranch }: {
  organizationId: string; data: BranchManagementData; onCreate?: typeof createBranch; onReload: () => void;
  onBlockers?: typeof loadBranchBlockers; onDeactivate?: typeof deactivateBranch;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiProblemError | null>(null);
  const [message, setMessage] = useState('');
  const owner = data.actorRole === 'OWNER';
  const [creating, setCreating] = useState(owner && data.branches.length === 0);
  const { register, handleSubmit, reset, formState: { errors } } = useForm<z.infer<typeof createSchema>>({ resolver: zodResolver(createSchema), defaultValues: { name: '' } });
  async function submit({ name }: { name: string }) {
    setError(null); setMessage(''); setBusy(true);
    try {
      const created = await onCreate(organizationId, name.trim());
      setMessage(`Sucursal ${created.name} creada. Ya podés seleccionarla en el encabezado.`);
      reset(); setCreating(false); onReload();
    } catch (cause) {
      setError(cause instanceof ApiProblemError ? cause : new ApiProblemError({ status: 0, code: 'REQUEST_FAILED', message: 'No pudimos crear la sucursal. Intentá nuevamente.' }));
    } finally { setBusy(false); }
  }
  return <section className={ui.page} aria-labelledby="branches-heading">
    <PageHeader id="branches-heading" title="Sucursales" subtitle="Los locales donde vendés y guardás mercadería.">
      {owner ? <CreateButton label="Nueva sucursal" open={creating} controls="branch-create" onClick={() => setCreating(!creating)} /> : null}
    </PageHeader>
    <ErrorSummary error={error} />
    {message ? <p role="status" className={ui.status}>{message}</p> : null}
    {creating ? <form id="branch-create" className={`${styles.page} ${ui.card} ${ui.padded} ${ui.formCard}`} onSubmit={handleSubmit(submit)} noValidate>
      <h2>Datos de la sucursal nueva</h2>
      <div className={styles.fields}><div><label htmlFor="branch-name">Nombre de la sucursal</label><input id="branch-name" aria-invalid={!!errors.name} {...register('name')} />{errors.name ? <p role="alert">Ingresá un nombre de hasta 255 caracteres.</p> : null}</div></div>
      <button type="submit" disabled={busy}>{busy ? 'Creando…' : 'Crear sucursal'}</button>
    </form> : null}
    <section className={ui.tableCard} aria-label="Listado de sucursales">
      {data.branches.length === 0 ? <div className={ui.empty}><p>No hay sucursales disponibles para tu usuario.</p></div> : <table className={ui.table}>
        <caption>Listado de sucursales</caption>
        <thead><tr><th scope="col">Sucursal</th><th scope="col">Estado</th>{owner ? <th scope="col"><span className={ui.hidden}>Acciones</span></th> : null}</tr></thead>
        <tbody>{data.branches.map((branch) => <BranchRow key={`${branch.id}:${branch.version}`} organizationId={organizationId} branch={branch} canDeactivate={owner}
          onBlockers={onBlockers} onDeactivate={onDeactivate} onReload={onReload} />)}</tbody>
      </table>}
      <div className={ui.footer}><p>{data.branches.length} {data.branches.length === 1 ? 'sucursal' : 'sucursales'}</p></div>
    </section>
  </section>;
}
