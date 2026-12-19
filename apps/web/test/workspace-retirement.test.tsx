import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Workspace } from '../src/features/identity/workspace';
import { WorkspaceSession } from '../src/features/identity/workspace-session';
import { useIdentityContext } from '../src/features/identity/identity-context';
const org = '11111111-1111-4111-8111-111111111111';
afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.clear(); useIdentityContext.getState().setActiveOrganizationId(null); });
it('reuses the workspace context between pages and removes it after retirement in another tab', async () => {
  useIdentityContext.getState().setActiveOrganizationId(org);
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async input => String(input).endsWith('/organizations')
    ? Response.json({ organizations: [{ organizationId: org, organizationName: 'Private organization', role: 'OWNER' }] })
    : Response.json({ actorRole: 'OWNER', branches: [{ id: org, name: 'Private branch', status: 'ACTIVE', version: 1 }] }));
  const { rerender } = render(<WorkspaceSession><Workspace page="branches" /></WorkspaceSession>);
  await screen.findAllByText('Private branch');
  rerender(<WorkspaceSession><Workspace key="offline" page="offline" /></WorkspaceSession>);
  expect(screen.getByText('Private organization')).toBeTruthy();
  expect(fetch.mock.calls.filter(([input]) => String(input).endsWith('/organizations'))).toHaveLength(1);
  fireEvent(window, new StorageEvent('storage', { key: 'uco:identity-retired', newValue: 'retired' }));
  rerender(<WorkspaceSession><Workspace key="branches" page="branches" /></WorkspaceSession>);
  expect(screen.getByRole('heading', { name: 'Acceso local cerrado' })).toBeTruthy();
  expect(screen.queryByText('Private branch')).toBeNull();
  expect(document.body.textContent).not.toContain('Private organization');
});
it('does not reload private views while server logout remains pending', () => {
  localStorage.setItem('uco:logout-pending', 'true');
  const fetch = vi.spyOn(globalThis, 'fetch');
  render(<WorkspaceSession><Workspace page="branches" /></WorkspaceSession>);
  expect(screen.getByText(/Falta confirmar el cierre/)).toBeTruthy();
  expect(fetch).not.toHaveBeenCalled();
});
