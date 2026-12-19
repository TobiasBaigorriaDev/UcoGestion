'use client';

import { useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';

import { ErrorSummary } from '../../components/error-summary';
import { ApiProblemError } from '../../lib/api/client';
import { loadUserManagement } from '../identity/user-management';
import { auditActionLabel, auditActionLabels, isAutomaticAuditAction } from './audit-labels';
import { loadAudit, type AuditFilters, type AuditPage } from './insights-api';
import { FilterSelect, PageHeader, sectionStyles as ui } from '../../components/section/section';

export type AuditPerson = { userId: string; email: string };
async function loadAuditPeople(organizationId: string): Promise<AuditPerson[]> {
  const data = await loadUserManagement(organizationId);
  return data.memberships.flatMap(member => member.userId ? [{ userId: member.userId, email: member.email }] : []);
}
const actionOptions = Object.entries(auditActionLabels).sort(([, left], [, right]) => left.localeCompare(right, 'es'));

export function AuditWorkspace({ organizationId, branches, timezone, load = loadAudit, loadPeople = loadAuditPeople }: {
  organizationId: string; branches: readonly { id: string; name: string }[]; timezone: string;
  load?: (organizationId: string, filters: AuditFilters) => Promise<AuditPage>;
  loadPeople?: (organizationId: string) => Promise<AuditPerson[]>;
}) {
  const [filters, setFilters] = useState({ branchId: '', action: '', actorUserId: '' });
  const [showAutomatic, setShowAutomatic] = useState(false);
  const people = useQuery({ queryKey: ['audit-people', organizationId], queryFn: () => loadPeople(organizationId) });
  const query = useInfiniteQuery({ queryKey: ['audit', organizationId, filters], initialPageParam: '',
    queryFn: ({ pageParam }) => load(organizationId, {
      ...(filters.branchId ? { branchId: filters.branchId } : {}),
      ...(filters.action ? { action: filters.action } : {}),
      ...(filters.actorUserId ? { actorUserId: filters.actorUserId } : {}),
      ...(pageParam ? { cursor: pageParam } : {}),
    }), getNextPageParam: (page) => page.nextCursor ?? undefined });
  const all = query.data?.pages.flatMap((page) => page.items) ?? [];
  const events = showAutomatic ? all : all.filter(item => !isAutomaticAuditAction(item.action));
  const hidden = all.length - events.length;
  const person = (userId: string) => people.data?.find(entry => entry.userId === userId)?.email ?? 'Otra persona';
  return <section className={ui.page} aria-labelledby="audit-heading">
    <PageHeader id="audit-heading" title="Auditoría" subtitle="Quién hizo qué y cuándo, en las sucursales que podés ver." />
    <section className={ui.tableCard} aria-label="Movimientos registrados">
      <div className={ui.toolbar}>
        <FilterSelect id="audit-action" label="Qué pasó" value={filters.action} onChange={(action) => setFilters({ ...filters, action })}
          options={[{ value: '', label: 'Todas las acciones' }, ...actionOptions.map(([value, label]) => ({ value, label }))]} />
        <FilterSelect id="audit-actor" label="Persona" value={filters.actorUserId} onChange={(actorUserId) => setFilters({ ...filters, actorUserId })}
          options={[{ value: '', label: 'Todas las personas' }, ...(people.data ?? []).map(entry => ({ value: entry.userId, label: entry.email }))]} />
        {branches.length > 1 ? <FilterSelect id="audit-branch" label="Sucursal" value={filters.branchId} onChange={(branchId) => setFilters({ ...filters, branchId })}
          options={[{ value: '', label: 'Todas las sucursales' }, ...branches.map((branch) => ({ value: branch.id, label: branch.name }))]} /> : null}
        <span className={ui.spacer} />
        <label className={ui.check}><input type="checkbox" checked={showAutomatic} onChange={(event) => setShowAutomatic(event.target.checked)} />
          Mostrar también tareas automáticas del sistema</label>
      </div>
      {query.isPending ? <div className={ui.empty}><p role="status">Cargando auditoría…</p></div> : null}
      {query.error ? <div className={ui.padded}><ErrorSummary error={query.error instanceof ApiProblemError ? query.error : new ApiProblemError({ status: 0, code: 'AUDIT_LOAD_FAILED', message: 'No pudimos cargar la auditoría. Intentá nuevamente.' })} />
        <div><button type="button" className={ui.secondary} onClick={() => void query.refetch()}>Reintentar</button></div></div> : null}
      {query.data ? <>
        {events.length ? <table className={ui.table}><caption>Movimientos registrados</caption>
          <thead><tr><th scope="col">Qué pasó</th><th scope="col">Persona</th><th scope="col">Sucursal</th><th scope="col">Fecha y hora</th></tr></thead>
          <tbody>{events.map((item) => <tr key={item.id}>
            <th scope="row"><strong>{auditActionLabel(item.action)}</strong></th>
            <td data-label="Persona">{person(item.actorUserId)}</td>
            <td data-label="Sucursal">{branches.find((branch) => branch.id === item.branchId)?.name ?? (item.branchId ? 'Otra sucursal' : 'Todo el negocio')}</td>
            <td data-label="Fecha y hora"><time dateTime={item.occurredAt}>{new Date(item.occurredAt).toLocaleString('es-AR', { timeZone: timezone })}</time></td>
          </tr>)}</tbody></table> : <div className={ui.empty}><p>{hidden ? 'Solo hay tareas automáticas en esta página.' : 'Sin movimientos para los filtros elegidos.'}</p></div>}
        <div className={ui.footer}><p>{events.length} {events.length === 1 ? 'movimiento' : 'movimientos'}{query.hasNextPage ? ' hasta ahora' : ''}</p>
          {query.hasNextPage ? <button type="button" className={ui.secondary} disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>{query.isFetchingNextPage ? 'Cargando…' : 'Cargar más eventos'}</button> : null}</div>
      </> : null}
    </section>
  </section>;
}
