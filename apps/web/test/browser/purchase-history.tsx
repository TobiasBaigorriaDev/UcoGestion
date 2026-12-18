import React from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '../../../../packages/ui/src/tokens.css';
import { OrganizationTimezone } from '../../src/components/organization-time';
import { PurchaseWorkspace } from '../../src/features/purchases/purchase-workspace';

const params = new URL(location.href).searchParams;
const organizationId = params.get('organizationId') ?? '';
const branchId = params.get('branchId') ?? '';
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const root = document.getElementById('root');
if (!root) throw new Error('Missing root');
createRoot(root).render(<QueryClientProvider client={client}><OrganizationTimezone.Provider value="UTC">
  <main style={{ maxWidth: 1280, margin: '0 auto', padding: 16 }}>
    <PurchaseWorkspace organizationId={organizationId} branchId={branchId} role="OWNER" timezone="UTC"
      branches={[{ id: branchId, name: 'Principal' }]} />
  </main>
</OrganizationTimezone.Provider></QueryClientProvider>);
