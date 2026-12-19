import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import axe from 'axe-core';

import { UserManagement } from '../src/features/identity/user-management.js';

afterEach(cleanup);

const branch = { id: 'branch-a', name: 'Principal', status: 'ACTIVE' as const };
const employee = { id: 'member-a', email: 'ana@example.com', role: 'EMPLOYEE' as const, status: 'ACTIVE' as const, version: 3, branchIds: ['branch-a'], hasOutsideScope: false };

it('limits ADMIN to non-owner roles and submits the version being edited', async () => {
  const changeRole = vi.fn().mockResolvedValue({ role: 'CASHIER', version: 4 });
  render(<UserManagement organizationId="org" data={{ actorRole: 'ADMIN', branches: [branch], memberships: [employee], invitations: [] }}
    onChangeRole={changeRole} onInvite={vi.fn()} onRevokeInvitation={vi.fn()} onReload={vi.fn()} />);
  await userEvent.click(screen.getByRole('button', { name: 'Editar ana@example.com' }));
  expect(screen.queryByRole('option', { name: 'Dueño' })).toBeNull();
  await userEvent.selectOptions(screen.getByLabelText('Rol de ana@example.com'), 'CASHIER');
  await userEvent.click(screen.getByRole('button', { name: 'Guardar cambios de ana@example.com' }));
  await waitFor(() => expect(changeRole).toHaveBeenCalledWith('org', 'member-a', 3, 'CASHIER', ['branch-a']));
});

it('shows version conflicts with a reload action', async () => {
  render(<UserManagement organizationId="org" data={{ actorRole: 'OWNER', branches: [branch], memberships: [employee], invitations: [] }}
    onChangeRole={vi.fn().mockRejectedValue({ code: 'MEMBERSHIP_VERSION_CONFLICT' })} onInvite={vi.fn()} onRevokeInvitation={vi.fn()} onReload={vi.fn()} />);
  await userEvent.click(screen.getByRole('button', { name: 'Editar ana@example.com' }));
  await userEvent.click(screen.getByRole('button', { name: 'Guardar cambios de ana@example.com' }));
  expect(await screen.findByRole('alert')).toHaveProperty('textContent', expect.stringContaining('Volvé a cargar'));
});

it('provides labeled controls without structural accessibility violations', async () => {
  const { container } = render(<UserManagement organizationId="org" data={{ actorRole: 'OWNER', branches: [branch], memberships: [employee], invitations: [] }}
    onChangeRole={vi.fn()} onInvite={vi.fn()} onRevokeInvitation={vi.fn()} onReload={vi.fn()} />);
  await userEvent.click(screen.getByRole('button', { name: 'Editar ana@example.com' }));
  expect((await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })).violations).toEqual([]);
});

it('lets a manager resend an expired invitation and announces the old-link invalidation', async () => {
  const resend = vi.fn().mockResolvedValue({ invitationId: 'invite-a', expiresAt: '2026-10-01T00:00:00.000Z' });
  render(<UserManagement organizationId="org" data={{ actorRole: 'OWNER', branches: [branch], memberships: [], invitations: [{ id: 'invite-a', email: 'ana@example.com', role: 'EMPLOYEE', status: 'EXPIRED', expiresAt: '2026-09-01T00:00:00.000Z', branchIds: ['branch-a'] }] }}
    onResendInvitation={resend} onReload={vi.fn()} />);
  const pending = within(screen.getByRole('table', { name: 'Invitaciones pendientes' })).getByRole('row', { name: /ana@example.com/ });
  expect(pending.textContent).toContain('Empleado');
  expect(pending.textContent).toContain('Vencida');
  await userEvent.click(screen.getByRole('button', { name: 'Reenviar invitación a ana@example.com' }));
  await waitFor(() => expect(resend).toHaveBeenCalledWith('org', 'invite-a'));
  expect(screen.getByRole('status').textContent).toContain('El enlace anterior dejó de ser válido');
});

it('shows each person as a short row and opens the editor on demand', async () => {
  render(<UserManagement organizationId="org" data={{ actorRole: 'OWNER', branches: [branch], memberships: [employee], invitations: [] }}
    onChangeRole={vi.fn()} onInvite={vi.fn()} onRevokeInvitation={vi.fn()} onReload={vi.fn()} />);
  const row = screen.getByRole('row', { name: /ana@example.com/ });
  expect(row.textContent).toContain('Empleado');
  expect(row.textContent).toContain('Principal');
  expect(screen.queryByLabelText('Rol de ana@example.com')).toBeNull();
  const edit = screen.getByRole('button', { name: 'Editar ana@example.com' });
  expect(edit.getAttribute('aria-expanded')).toBe('false');
  await userEvent.click(edit);
  expect(edit.getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByLabelText('Rol de ana@example.com')).toBeTruthy();
});

it('invites from a form that opens on demand and closes once sent', async () => {
  const invite = vi.fn().mockResolvedValue({ invitationId: 'invite-a', expiresAt: '2026-10-01T00:00:00.000Z' });
  render(<UserManagement organizationId="org" data={{ actorRole: 'OWNER', branches: [branch], memberships: [employee], invitations: [] }}
    onInvite={invite} onReload={vi.fn()} />);
  expect(screen.queryByLabelText('Correo electrónico')).toBeNull();
  expect(screen.queryByRole('heading', { name: 'Invitaciones pendientes' })).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Invitar persona' }));
  await userEvent.type(screen.getByLabelText('Correo electrónico'), 'leo@example.com');
  await userEvent.click(screen.getByRole('checkbox', { name: 'Principal' }));
  await userEvent.click(screen.getByRole('button', { name: 'Enviar invitación' }));
  await waitFor(() => expect(invite).toHaveBeenCalledOnce());
  await waitFor(() => expect(screen.queryByLabelText('Correo electrónico')).toBeNull());
});

it('pauses from the row menu and asks before revoking access', async () => {
  const changeStatus = vi.fn().mockResolvedValue({ status: 'INACTIVE', version: 4 });
  const revoke = vi.fn().mockResolvedValue({ status: 'REVOKED', version: 4 });
  render(<UserManagement organizationId="org" data={{ actorRole: 'OWNER', branches: [branch], memberships: [employee], invitations: [] }}
    onChangeStatus={changeStatus} onRevokeMembership={revoke} onReload={vi.fn()} />);
  const menu = screen.getByRole('button', { name: 'Más acciones de ana@example.com' });
  await userEvent.click(menu);
  await userEvent.click(screen.getByRole('button', { name: 'Pausar acceso de ana@example.com' }));
  await waitFor(() => expect(changeStatus).toHaveBeenCalledWith('org', 'member-a', 3, 'INACTIVE'));
  await userEvent.click(menu);
  await userEvent.click(screen.getByRole('button', { name: 'Revocar acceso de ana@example.com' }));
  expect(revoke).not.toHaveBeenCalled();
  expect(screen.getByRole('group', { name: '¿Revocar el acceso de ana@example.com?' })).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Sí, revocar el acceso' }));
  await waitFor(() => expect(revoke).toHaveBeenCalledWith('org', 'member-a', 3));
});
