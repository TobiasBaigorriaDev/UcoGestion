'use client';
import { OrganizationTime } from '../../components/organization-time';

import { useRef, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { z } from 'zod';

import { ErrorSummary } from '../../components/error-summary';
import { NavIcon } from '../../components/nav-icons';
import { CreateButton, InitialsAvatar, PageHeader, Pill, RowMenu, sectionStyles as ui } from '../../components/section/section';
import { ApiClient, ApiProblemError } from '../../lib/api/client';
import styles from './management.module.css';
import { ConfirmQuestion } from '../../components/confirm-action';
import { EntityAction } from '../../components/entity-action';

const roleSchema = z.enum(['OWNER', 'ADMIN', 'CASHIER', 'EMPLOYEE']);
const branchSchema = z.object({ id: z.string(), name: z.string(), status: z.enum(['ACTIVE', 'INACTIVE']) });
const memberSchema = z.object({ id: z.string(), userId: z.string().optional(), email: z.string(), role: roleSchema, status: z.enum(['ACTIVE', 'INACTIVE', 'REVOKED']), version: z.number().int(), branchIds: z.array(z.string()), hasOutsideScope: z.boolean() });
const invitationSchema = z.object({ id: z.string(), email: z.string(), role: roleSchema, status: z.string(), expiresAt: z.string(), branchIds: z.array(z.string()) });
const dataSchema = z.object({ actorRole: roleSchema, branches: z.array(branchSchema), memberships: z.array(memberSchema), invitations: z.array(invitationSchema) });
const inviteSchema = z.object({ email: z.email(), role: roleSchema });
export type UserManagementData = z.infer<typeof dataSchema>;
type Role = z.infer<typeof roleSchema>;
type InviteValues = z.infer<typeof inviteSchema>;
const client = new ApiClient();

async function mutation<T>(organizationId: string, path: string, method: 'POST' | 'PATCH' | 'DELETE', schema: z.ZodType<T>, body?: unknown, version?: number): Promise<T> {
  const csrf = await client.request('/auth/csrf', { method: 'GET', parse: (value) => z.object({ csrfToken: z.string() }).parse(value) });
  if (!csrf) throw new Error('CSRF unavailable');
  const result = await client.request(path, { method, organizationId, csrfToken: csrf.csrfToken, idempotencyKey: crypto.randomUUID(), ...(version === undefined ? {} : { ifMatch: String(version) }), body, parse: (value) => schema.parse(value) });
  if (!result) throw new Error('Empty response');
  return result;
}

export async function loadUserManagement(organizationId: string): Promise<UserManagementData> {
  const data = await client.request('/users/management', { method: 'GET', organizationId, parse: (value) => dataSchema.parse(value) });
  if (!data) throw new Error('Empty response');
  return data;
}
export async function inviteUser(organizationId: string, email: string, role: Role, branchIds: string[]) {
  return mutation(organizationId, '/users/invitations', 'POST', z.object({ invitationId: z.string(), expiresAt: z.string() }), { email, role, branchIds });
}
export async function revokeInvitation(organizationId: string, id: string) {
  return mutation(organizationId, `/users/invitations/${encodeURIComponent(id)}`, 'DELETE', z.object({ invitationId: z.string(), status: z.literal('REVOKED') }));
}
export async function resendInvitation(organizationId: string, id: string) {
  return mutation(organizationId, `/users/invitations/${encodeURIComponent(id)}/resend`, 'POST', z.object({ invitationId: z.string(), expiresAt: z.string() }));
}
export async function changeMembershipRole(organizationId: string, id: string, version: number, role: Role, branchIds: string[]) {
  return mutation(organizationId, `/users/memberships/${encodeURIComponent(id)}/role`, 'PATCH', z.object({ role: roleSchema, version: z.number().int() }), { role, branchIds }, version);
}
export async function changeMembershipStatus(organizationId: string, id: string, version: number, status: 'ACTIVE' | 'INACTIVE') {
  return mutation(organizationId, `/users/memberships/${encodeURIComponent(id)}/status`, 'PATCH', z.object({ status: z.enum(['ACTIVE', 'INACTIVE']), version: z.number().int() }), { status }, version);
}
export async function revokeMembership(organizationId: string, id: string, version: number) {
  return mutation(organizationId, `/users/memberships/${encodeURIComponent(id)}`, 'DELETE', z.object({ revokedAt: z.string(), version: z.number().int() }), undefined, version);
}

function asError(cause: unknown): ApiProblemError {
  if (cause instanceof ApiProblemError && (cause.code === 'MEMBERSHIP_VERSION_CONFLICT' || cause.code === 'VERSION_CONFLICT') || typeof cause === 'object' && cause !== null && 'code' in cause && (cause.code === 'MEMBERSHIP_VERSION_CONFLICT' || cause.code === 'VERSION_CONFLICT')) {
    return new ApiProblemError({ status: 409, code: 'VERSION_CONFLICT', message: 'Otra persona modificó esta membresía. Volvé a cargar antes de guardar.' });
  }
  return cause instanceof ApiProblemError ? cause : new ApiProblemError({ status: 0, code: 'REQUEST_FAILED', message: 'No pudimos completar la solicitud. Intentá nuevamente.' });
}

const roleLabels: Record<Role, string> = { OWNER: 'Dueño', ADMIN: 'Administrador', CASHIER: 'Cajero', EMPLOYEE: 'Empleado' };

export function UserManagement({ organizationId, data, onInvite = inviteUser, onRevokeInvitation = revokeInvitation, onResendInvitation = resendInvitation, onChangeRole = changeMembershipRole, onChangeStatus = changeMembershipStatus, onRevokeMembership = revokeMembership, onReload }: {
  organizationId: string;
  data: UserManagementData;
  onInvite?: typeof inviteUser;
  onRevokeInvitation?: typeof revokeInvitation;
  onResendInvitation?: typeof resendInvitation;
  onChangeRole?: typeof changeMembershipRole;
  onChangeStatus?: typeof changeMembershipStatus;
  onRevokeMembership?: typeof revokeMembership;
  onReload: () => void;
}) {
  const [error, setError] = useState<ApiProblemError | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [inviteBranches, setInviteBranches] = useState<string[]>([]);
  const { register, handleSubmit, watch, formState: { errors }, reset } = useForm<InviteValues>({ resolver: zodResolver(inviteSchema), defaultValues: { email: '', role: 'EMPLOYEE' } });
  const inviteRole = watch('role');
  const allowedRoles: Role[] = data.actorRole === 'OWNER' ? ['OWNER', 'ADMIN', 'CASHIER', 'EMPLOYEE'] : ['ADMIN', 'CASHIER', 'EMPLOYEE'];
  async function run(action: () => Promise<unknown>, success: string): Promise<boolean> {
    setBusy(true); setError(null); setMessage('');
    try { await action(); setMessage(success); onReload(); return true; }
    catch (cause) { setError(asError(cause)); return false; }
    finally { setBusy(false); }
  }
  async function submitInvite(values: InviteValues) {
    if (values.role !== 'OWNER' && inviteBranches.length === 0) { setError(new ApiProblemError({ status: 400, code: 'BRANCH_REQUIRED', message: 'Seleccioná al menos una sucursal para esta invitación.' })); return; }
    if (await run(() => onInvite(organizationId, values.email, values.role, values.role === 'OWNER' ? [] : inviteBranches), 'Invitación creada.')) {
      reset(); setInviteBranches([]); setInviting(false);
    }
  }
  return <section className={ui.page} aria-labelledby="users-heading">
    <PageHeader id="users-heading" title="Usuarios" subtitle="Quién entra a tu negocio, con qué rol y en qué sucursales.">
      <CreateButton label="Invitar persona" open={inviting} controls="invite-form" onClick={() => setInviting(!inviting)} />
    </PageHeader>
    <ErrorSummary error={error} />
    {error?.code === 'VERSION_CONFLICT' ? <div><button type="button" className={ui.secondary} onClick={onReload}>Volver a cargar</button></div> : null}
    {message ? <p role="status" className={ui.status}>{message}</p> : null}
    {inviting ? <form id="invite-form" className={`${styles.page} ${ui.card} ${ui.padded} ${ui.formCard}`} onSubmit={handleSubmit(submitInvite)} noValidate>
      <div><h2>Invitar a una persona</h2><p className={ui.note}>Le llega un correo con un enlace para crear su acceso.</p></div>
      <div className={styles.fields}><div><label htmlFor="invite-email">Correo electrónico</label><input id="invite-email" type="email" autoComplete="email" aria-invalid={!!errors.email} {...register('email')} />{errors.email ? <p role="alert">Ingresá un correo válido.</p> : null}</div>
      <div><label htmlFor="invite-role">Rol</label><select id="invite-role" {...register('role')}>{allowedRoles.map((role) => <option key={role} value={role}>{roleLabels[role]}</option>)}</select></div></div>
      {inviteRole === 'OWNER' ? <p>El dueño tiene acceso a todas las sucursales.</p>
        : <BranchChecks legend="Sucursales asignadas" branches={data.branches} selected={inviteBranches} disabled={busy} onChange={setInviteBranches} />}
      <button type="submit" disabled={busy}>Enviar invitación</button>
    </form> : null}
    {data.invitations.length ? <section className={ui.tableCard} aria-labelledby="invites-heading">
      <div className={ui.cardHeader}><h2 id="invites-heading">Invitaciones pendientes</h2><p>Todavía no crearon su acceso.</p></div>
      <table className={ui.table}><caption>Invitaciones pendientes</caption>
        <thead><tr><th scope="col">Correo</th><th scope="col">Rol</th><th scope="col">Vencimiento</th><th scope="col"><span className={ui.hidden}>Acciones</span></th></tr></thead>
        <tbody>{data.invitations.map((invitation) => <InvitationRow key={invitation.id} invitation={invitation} busy={busy}
          onResend={() => void run(() => onResendInvitation(organizationId, invitation.id), 'Invitación reenviada. El enlace anterior dejó de ser válido.')}
          onRevoke={() => void run(() => onRevokeInvitation(organizationId, invitation.id), 'Invitación revocada.')} />)}</tbody>
      </table>
    </section> : null}
    <section className={ui.tableCard} aria-labelledby="members-heading">
      <div className={ui.cardHeader}><h2 id="members-heading">Personas con acceso</h2></div>
      {data.memberships.length === 0 ? <div className={ui.empty}><p>No hay personas administrables en tu alcance.</p></div> : <table className={ui.table}>
        <caption>Personas con acceso</caption>
        <thead><tr><th scope="col">Persona</th><th scope="col">Rol</th><th scope="col">Sucursales</th><th scope="col">Estado</th><th scope="col"><span className={ui.hidden}>Acciones</span></th></tr></thead>
        <tbody>{data.memberships.map((member) => <MemberRow key={`${member.id}:${member.version}`} member={member} branches={data.branches} allowedRoles={allowedRoles} busy={busy}
          onSave={(role, branchIds) => run(() => onChangeRole(organizationId, member.id, member.version, role, branchIds), 'Acceso actualizado.')}
          onStatus={() => run(() => onChangeStatus(organizationId, member.id, member.version, member.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE'), member.status === 'ACTIVE' ? 'Acceso pausado. Podés reactivarlo cuando quieras.' : 'Acceso reactivado.')}
          onRevoke={() => run(() => onRevokeMembership(organizationId, member.id, member.version), 'Acceso revocado.')} />)}</tbody>
      </table>}
      <div className={ui.footer}><p>{data.memberships.length} {data.memberships.length === 1 ? 'persona' : 'personas'}</p></div>
    </section>
  </section>;
}

function BranchChecks({ legend, branches, selected, disabled, onChange }: {
  legend: string; branches: UserManagementData['branches']; selected: string[]; disabled: boolean; onChange: (branchIds: string[]) => void;
}) {
  return <fieldset><legend>{legend}</legend><div className={styles.checks}>{branches.filter((branch) => branch.status === 'ACTIVE').map((branch) =>
    <label key={branch.id}><input type="checkbox" checked={selected.includes(branch.id)} disabled={disabled}
      onChange={(event) => onChange(event.target.checked ? [...selected, branch.id] : selected.filter((id) => id !== branch.id))} />{branch.name}</label>)}</div></fieldset>;
}

function InvitationRow({ invitation, busy, onResend, onRevoke }: {
  invitation: UserManagementData['invitations'][number]; busy: boolean; onResend: () => void; onRevoke: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const revoke = useRef<HTMLButtonElement>(null);
  return <>
    <tr>
      <th scope="row"><strong>{invitation.email}</strong></th>
      <td data-label="Rol" className={ui.noWrap}>{roleLabels[invitation.role]}</td>
      <td data-label="Vencimiento">{invitation.status === 'EXPIRED' ? <Pill tone="warning">Vencida</Pill> : <OrganizationTime value={invitation.expiresAt} dateOnly />}</td>
      <td className={ui.actions}><div>
        <button type="button" className={ui.secondary} disabled={busy} onClick={onResend}><EntityAction label="Reenviar" name={`invitación a ${invitation.email}`} /></button>
        {invitation.status === 'PENDING' ? <button ref={revoke} type="button" className={ui.secondary} disabled={busy} aria-expanded={asking}
          onClick={() => setAsking(!asking)}><EntityAction label="Revocar" name={`invitación de ${invitation.email}`} /></button> : null}
      </div></td>
    </tr>
    {asking ? <tr className={ui.expanded}><td colSpan={4}><ConfirmQuestion title={`¿Revocar la invitación de ${invitation.email}?`} confirmLabel="Sí, revocar la invitación" busy={busy}
      onBack={() => { setAsking(false); revoke.current?.focus(); }} onConfirm={() => { setAsking(false); onRevoke(); }}><p>El enlace enviado deja de funcionar.</p></ConfirmQuestion></td></tr> : null}
  </>;
}

const memberStatus = { ACTIVE: ['success', 'Activo'], INACTIVE: ['warning', 'En pausa'], REVOKED: ['danger', 'Revocado'] } as const;

function MemberRow({ member, branches, allowedRoles, busy, onSave, onStatus, onRevoke }: {
  member: UserManagementData['memberships'][number]; branches: UserManagementData['branches']; allowedRoles: Role[]; busy: boolean;
  onSave: (role: Role, branchIds: string[]) => Promise<boolean>; onStatus: () => Promise<boolean>; onRevoke: () => Promise<boolean>;
}) {
  const [role, setRole] = useState<Role>(member.role);
  const [branchIds, setBranchIds] = useState(member.branchIds);
  const [mode, setMode] = useState<'closed' | 'edit' | 'revoke'>('closed');
  const edit = useRef<HTMLButtonElement>(null);
  const panelId = `member-panel-${member.id}`;
  const [tone, statusLabel] = memberStatus[member.status];
  const branchNames = member.role === 'OWNER' ? 'Todas las sucursales'
    : branches.filter((branch) => member.branchIds.includes(branch.id)).map((branch) => branch.name).join(', ') || 'Sin sucursales';
  const close = () => { setMode('closed'); edit.current?.focus(); };
  return <>
    <tr data-muted={member.status !== 'ACTIVE'}>
      <th scope="row" className={ui.wide}><span className={ui.identity}><InitialsAvatar name={member.email} /><strong>{member.email}</strong></span></th>
      <td data-label="Rol" className={ui.noWrap}>{roleLabels[member.role]}</td>
      <td data-label="Sucursales">{branchNames}</td>
      <td data-label="Estado"><Pill tone={tone}>{statusLabel}</Pill></td>
      <td className={ui.actions}>{member.status !== 'REVOKED' ? <div>
        <button ref={edit} type="button" className={ui.iconButton} aria-label={`Editar ${member.email}`} aria-expanded={mode === 'edit'} aria-controls={panelId}
          onClick={() => { setRole(member.role); setBranchIds(member.branchIds); setMode(mode === 'edit' ? 'closed' : 'edit'); }}><NavIcon name="pencil" /></button>
        <RowMenu label={`Más acciones de ${member.email}`}>
          <button type="button" disabled={busy} onClick={() => void onStatus()}><EntityAction label={member.status === 'ACTIVE' ? 'Pausar acceso' : 'Reactivar acceso'} name={`de ${member.email}`} /></button>
          {member.status === 'ACTIVE' ? <button type="button" data-danger="true" disabled={busy} onClick={() => setMode('revoke')}><EntityAction label="Revocar acceso" name={`de ${member.email}`} /></button> : null}
        </RowMenu>
      </div> : null}</td>
    </tr>
    {mode !== 'closed' ? <tr className={ui.expanded}><td colSpan={5}><div id={panelId} className={styles.page}>
      {mode === 'edit' ? <>
        <div className={styles.fields}><div><label htmlFor={`role-${member.id}`}>Rol de {member.email}</label><select id={`role-${member.id}`} value={role} disabled={busy} onChange={(event) => setRole(roleSchema.parse(event.target.value))}>{allowedRoles.map((value) => <option key={value} value={value}>{roleLabels[value]}</option>)}</select></div></div>
        {role !== 'OWNER' ? <><BranchChecks legend={`Sucursales de ${member.email}`} branches={branches} selected={branchIds} disabled={busy} onChange={setBranchIds} />
          {member.hasOutsideScope ? <p className={ui.note}>Esta persona también tiene acceso a sucursales fuera de tu alcance. Se conservarán.</p> : null}</> : <p>Acceso a todas las sucursales.</p>}
        {member.status !== 'ACTIVE' ? <p className={ui.note}>Reactivá el acceso para cambiar el rol o las sucursales.</p> : null}
        <div className={styles.actions}>
          <button type="submit" disabled={busy || member.status !== 'ACTIVE' || role !== 'OWNER' && branchIds.length === 0}
            onClick={() => void onSave(role, role === 'OWNER' ? [] : branchIds).then((saved) => { if (saved) setMode('closed'); })}><EntityAction label="Guardar cambios" name={`de ${member.email}`} /></button>
          <button type="button" disabled={busy} onClick={close}>Cancelar</button>
        </div>
      </> : <ConfirmQuestion title={`¿Revocar el acceso de ${member.email}?`} confirmLabel="Sí, revocar el acceso" busy={busy} onBack={close} onConfirm={() => { setMode('closed'); void onRevoke(); }}>
        <p>La persona deja de entrar a este negocio de inmediato, también en sus equipos. Su historial se conserva. Para volver a darle acceso hay que invitarla de nuevo. Si es por un tiempo, usá «Pausar acceso».</p>
      </ConfirmQuestion>}
    </div></td></tr> : null}
  </>;
}
