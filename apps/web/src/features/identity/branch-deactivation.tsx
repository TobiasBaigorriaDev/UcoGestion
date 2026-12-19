'use client';
import { useState } from 'react';
import { z } from 'zod';
import { ApiClient, ApiProblemError } from '../../lib/api/client';
import { CashCommandRetry, cashRejectionIsDefinitive } from '../cash/cash-api';
import { ErrorSummary } from '../../components/error-summary';
import { Pill, sectionStyles as ui } from '../../components/section/section';
import { useIdentityContext } from './identity-context';
import styles from './management.module.css';
import { EntityAction } from '../../components/entity-action';

const count = z.string().regex(/^\d+$/);
const blockersSchema = z.strictObject({ sessions: count, pending: count, conflicts: count, uncertainty: count });
const resultSchema = z.object({ id: z.string(), name: z.string(), status: z.literal('INACTIVE'), version: z.number().int() });
const client = new ApiClient();
export async function loadBranchBlockers(organizationId: string, branchId: string) {
  const result = await client.request(`/branches/${encodeURIComponent(branchId)}/deactivation-blockers`, { method: 'GET', organizationId, parse: v => blockersSchema.parse(v) });
  if (!result) throw new Error('Empty branch blockers');
  return result;
}
export async function deactivateBranch(organizationId: string, branchId: string, version: number) {
  const retry = new CashCommandRetry(`branch:${organizationId}:${branchId}`);
  const key = await retry.key('deactivate', { branchId, version });
  try {
    const csrf = await client.request('/auth/csrf', { method: 'GET', parse: v => z.object({ csrfToken: z.string() }).parse(v) });
    if (!csrf) throw new Error('CSRF unavailable');
    const result = await client.request(`/branches/${encodeURIComponent(branchId)}/deactivate`, { method: 'POST', organizationId,
      idempotencyKey: key, ifMatch: `"${version}"`, csrfToken: csrf.csrfToken, body: {}, parse: v => resultSchema.parse(v) });
    if (!result) throw new Error('Empty deactivation response');
    retry.complete('deactivate');
    if (useIdentityContext.getState().activeBranchId === branchId) useIdentityContext.getState().setActiveBranchId(null);
    return result;
  } catch (cause) { if (cashRejectionIsDefinitive(cause)) retry.complete('deactivate'); throw cause; }
}

/** A branch in the list. Its deactivation is reviewed and confirmed in a panel below the row. */
export function BranchRow({ organizationId, branch, canDeactivate, onBlockers = loadBranchBlockers, onDeactivate = deactivateBranch, onReload }: {
  organizationId: string; branch: { id: string; name: string; status: 'ACTIVE' | 'INACTIVE'; version: number }; canDeactivate: boolean;
  onBlockers?: typeof loadBranchBlockers; onDeactivate?: typeof deactivateBranch; onReload: () => void;
}) {
  const [blockers, setBlockers] = useState<z.infer<typeof blockersSchema> | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<ApiProblemError | null>(null);
  async function review() {
    setBusy(true); setError(null); setConfirmed(false);
    try { setBlockers(await onBlockers(organizationId, branch.id)); }
    catch { setError(new ApiProblemError({ status: 0, code: 'BLOCKERS_UNAVAILABLE', message: 'No pudimos verificar la sucursal. Reintentá la revisión.' })); }
    finally { setBusy(false); }
  }
  async function submit() {
    if (!confirmed || !blockers || Object.values(blockers).some(v => v !== '0')) return;
    setBusy(true); setError(null);
    try { await onDeactivate(organizationId, branch.id, branch.version); setDone(true); onReload(); }
    catch (cause) {
      setError(cause instanceof ApiProblemError ? cause : new ApiProblemError({ status: 0, code: 'REQUEST_FAILED', message: 'No recibimos la confirmación. Reintentá con los mismos datos.' }));
      if (cause instanceof ApiProblemError && cause.code === 'BRANCH_DEACTIVATION_BLOCKED') {
        setConfirmed(false); setBlockers(null);
        try { setBlockers(await onBlockers(organizationId, branch.id)); } catch { /* Keep manual review available. */ }
      }
      if (cause instanceof ApiProblemError && cause.code === 'BRANCH_VERSION_CONFLICT') { setBlockers(null); setConfirmed(false); onReload(); }
    } finally { setBusy(false); }
  }
  const blocked = blockers && Object.values(blockers).some(v => v !== '0');
  const active = branch.status === 'ACTIVE' && !done;
  const panelId = `branch-panel-${branch.id}`;
  return <>
    <tr data-muted={!active}>
      <th scope="row"><strong>{branch.name}</strong></th>
      <td data-label="Estado"><Pill tone={active ? 'success' : 'neutral'}>{active ? 'Activa' : 'Inactiva'}</Pill></td>
      {canDeactivate ? <td className={ui.actions}>{active ? <div>
        <button className={ui.secondary} type="button" disabled={busy} aria-expanded={!!blockers} aria-controls={panelId} onClick={() => void review()}>
          {busy ? 'Verificando…' : <EntityAction label="Revisar desactivación" name={`de ${branch.name}`} />}</button>
      </div> : null}</td> : null}
    </tr>
    {done || error || blockers ? <tr className={ui.expanded}><td colSpan={3}><div id={panelId} className={styles.page}>
      {done ? <p role="status" className={ui.status}>{branch.name} desactivada. El historial se conserva.</p> : <>
        <ErrorSummary error={error} />
        {blockers ? <section className={styles.page} aria-label={`Desactivación de ${branch.name}`}>
          <p>El historial se conserva. Una sucursal inactiva no admite nuevas operaciones.</p>
          {blocked ? <><p role="status"><strong>La sucursal tiene bloqueos pendientes.</strong></p><ul className={styles.branchBlockers}>
            {blockers.sessions !== '0' ? <li>Sesiones abiertas o con conflicto: {blockers.sessions}. <a href="/workspace/cash-sessions">Revisar sesiones de caja</a></li> : null}
            {blockers.pending !== '0' ? <li>Operaciones pendientes: {blockers.pending}. <a href="/workspace/offline">Sincronizar equipos</a></li> : null}
            {blockers.conflicts !== '0' ? <li>Conflictos de inventario: {blockers.conflicts}. <a href="/workspace/inventory">Revisar inventario</a></li> : null}
            {blockers.uncertainty !== '0' ? <li>Incertidumbre offline: {blockers.uncertainty}. Sincronizá todos los equipos y completá la barrera de configuración. El vencimiento o la revocación no eliminan este bloqueo.</li> : null}
          </ul></> : <><p>No se detectaron bloqueos. Se verificarán otra vez al confirmar.</p>
            <div className={styles.checks}><label><input type="checkbox" checked={confirmed} disabled={busy} onChange={e => setConfirmed(e.target.checked)} />Confirmo la desactivación de {branch.name}.</label></div></>}
          <div className={styles.actions}>
            {blocked ? null : <button type="submit" disabled={busy || !confirmed} onClick={() => void submit()}><EntityAction label="Desactivar" name={branch.name} /></button>}
            <button type="button" disabled={busy} onClick={() => { setBlockers(null); setConfirmed(false); setError(null); }}>Cerrar revisión</button>
          </div>
        </section> : null}
      </>}
    </div></td></tr> : null}
  </>;
}
