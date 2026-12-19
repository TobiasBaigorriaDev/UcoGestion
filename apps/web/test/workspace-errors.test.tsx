import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Workspace } from '../src/features/identity/workspace';
import { WorkspaceSession } from '../src/features/identity/workspace-session';
import { useIdentityContext } from '../src/features/identity/identity-context';
const org = '11111111-1111-4111-8111-111111111111';
afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.clear();
  useIdentityContext.getState().setActiveBranchId(null);
  useIdentityContext.getState().setActiveOrganizationId(null); });
it('T225 preserves the report page heading when timezone loading fails', async () => {
  useIdentityContext.getState().setActiveOrganizationId(org);
  vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
    if (String(input).endsWith('/organizations')) return Response.json({ organizations: [{ organizationId: org, organizationName: 'Uco', role: 'OWNER' }] });
    if (String(input).endsWith('/branches')) return Response.json({ actorRole: 'OWNER', branches: [] });
    return Response.json({ status: 403, code: 'FORBIDDEN', detail: 'No disponible', traceId: 'test' }, { status: 403, headers: { 'Content-Type': 'application/problem+json' } });
  });
  render(<WorkspaceSession><Workspace page="reports" /></WorkspaceSession>);
  await screen.findByRole('button', { name: 'Reintentar' }, { timeout: 15000 });
  expect(screen.getByRole('heading', { name: 'Reportes', level: 1 })).toBeTruthy();
}, 20000);

it('D07 keeps navigation available while purchases wait for the organization timezone', async () => {
  const branch = '22222222-2222-4222-8222-222222222222';
  useIdentityContext.getState().setActiveOrganizationId(org);
  useIdentityContext.getState().setActiveBranchId(branch);
  vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
    if (String(input).endsWith('/organizations')) return Response.json({ organizations: [
      { organizationId: org, organizationName: 'Uco', role: 'OWNER' }] });
    if (String(input).endsWith('/branches')) return Response.json({ actorRole: 'OWNER', branches: [
      { id: branch, name: 'Principal', status: 'ACTIVE' }] });
    return Response.json({ status: 503, code: 'SETTINGS_UNAVAILABLE', detail: 'Zona horaria no disponible',
      traceId: 'test' }, { status: 503, headers: { 'Content-Type': 'application/problem+json' } });
  });
  render(<WorkspaceSession><Workspace page="purchases" /></WorkspaceSession>);
  await screen.findByRole('button', { name: 'Reintentar' }, { timeout: 15000 });
  expect(screen.getByRole('navigation', { name: 'Navegación principal' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: 'Historial de compras' })).toBeNull();
}, 20000);

it('D08 sends an expired session to the login instead of retrying forever', async () => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ status: 401, code: 'SESSION_INVALID',
    detail: 'Iniciá sesión nuevamente.', traceId: 'test' }, { status: 401, headers: { 'Content-Type': 'application/problem+json' } }));
  render(<WorkspaceSession><Workspace page="cash-sessions" /></WorkspaceSession>);
  const login = await screen.findByRole('link', { name: 'Iniciar sesión' }, { timeout: 15000 });
  expect(login.getAttribute('href')).toBe('/login');
  expect(screen.queryByRole('button', { name: 'Reintentar' })).toBeNull();
}, 20000);
