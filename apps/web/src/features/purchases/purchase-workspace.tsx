'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';

import { ErrorSummary } from '../../components/error-summary';
import { ApiClient, ApiProblemError } from '../../lib/api/client';
import { loadCatalog } from '../catalog/catalog-read';
import { loadSuppliers } from '../suppliers/supplier-management';
import { loadCheckoutContext } from '../sales/sales-api';
import { PurchaseCreation } from './purchase-creation';
import { PurchaseHistory, type PurchaseSelection } from './purchase-history';
import { PurchaseLookup } from './purchase-lookup';
import { CreateButton, PageHeader, sectionStyles as ui } from '../../components/section/section';

const client = new ApiClient();
const supplierSchema = z.object({ id: z.string(), name: z.string(), status: z.string() });

async function receptionSuppliers(organizationId: string, branchId: string) {
  const response = await client.request(`/suppliers/reception/${encodeURIComponent(branchId)}`,
    { method: 'GET', organizationId,
      parse: (raw) => z.object({ items: z.array(supplierSchema) }).parse(raw) });
  return response?.items ?? [];
}

export function PurchaseWorkspace({ organizationId, branchId, role, timezone, branches }: {
  organizationId: string; branchId: string; role: 'OWNER' | 'ADMIN' | 'EMPLOYEE';
  timezone: string; branches: readonly { id: string; name: string }[];
}) {
  const queryClient = useQueryClient();
  const employee = role === 'EMPLOYEE';
  const [selection, setSelection] = useState<PurchaseSelection | null>(null);
  const [creating, setCreating] = useState(employee);
  const [message, setMessage] = useState('');
  const refreshHistory = () => {
    void queryClient.invalidateQueries({ queryKey: ['purchase-history', organizationId] });
    void queryClient.invalidateQueries({ queryKey: ['purchase-trends', organizationId] });
  };
  const catalog = useQuery({ queryKey: ['purchase-catalog', organizationId],
    queryFn: () => loadCatalog(organizationId) });
  const suppliers = useQuery({ queryKey: ['purchase-suppliers', organizationId, branchId, role],
    queryFn: () => role === 'EMPLOYEE' ? receptionSuppliers(organizationId, branchId)
      : loadSuppliers(organizationId) });
  const checkout = useQuery({ queryKey: ['purchase-checkout', organizationId, branchId],
    queryFn: () => loadCheckoutContext(organizationId, branchId), enabled: role !== 'EMPLOYEE' });
  const failure = catalog.error ?? suppliers.error ?? checkout.error;
  const context = !failure && catalog.data && suppliers.data && (employee || checkout.data)
    ? { suppliers: suppliers.data, items: catalog.data.items } : null;
  const paymentMethods = checkout.data?.paymentMethods ?? [], sessions = checkout.data?.sessions ?? [];
  return <div className={ui.page}>
    <PageHeader title="Compras" subtitle={employee ? 'Registrá mercadería recibida o consultá tus recepciones.'
      : 'Registrá la mercadería que compraste y revisá compras anteriores.'}>
      {employee ? null : <CreateButton label="Nueva compra" open={creating} controls="purchase-create"
        onClick={() => { setMessage(''); setCreating(!creating); }} />}
    </PageHeader>
    {failure ? <><ErrorSummary error={failure instanceof ApiProblemError ? failure
      : new ApiProblemError({ status: 0, code: 'PURCHASE_CONTEXT_FAILED',
        message: 'No pudimos cargar los datos de compra. Intentá nuevamente.' })} />
      <div><button type="button" className={ui.secondary}
        onClick={() => { void catalog.refetch(); void suppliers.refetch(); void checkout.refetch(); }}>Reintentar</button></div></>
      : !context ? <p role="status">Cargando datos de compra…</p> : null}
    {message ? <p role="status" className={ui.status}>{message}</p> : null}
    {/* Hidden, not removed: closing the form keeps a half-written purchase. */}
    <div id="purchase-create" hidden={!creating}>{context ? <PurchaseCreation organizationId={organizationId} branchId={branchId} role={role}
      suppliers={context.suppliers.filter((supplier) => supplier.status === 'ACTIVE')}
      items={context.items.filter((item) => item.type === 'PRODUCT' && item.status === 'ACTIVE')}
      paymentMethods={paymentMethods} sessions={sessions}
      onConfirmed={(purchase) => {
        refreshHistory();
        if (employee) return;
        setCreating(false);
        setMessage(purchase.status === 'PAID' ? 'Compra registrada y pagada.' : 'Compra registrada. Queda pendiente de pago.');
      }} /> : null}</div>
    <PurchaseLookup organizationId={organizationId} branchId={branchId} role={role} ready={!!context}
      selection={selection} onChanged={refreshHistory} paymentMethods={paymentMethods} sessions={sessions}>
      {(search, detail) => employee ? <>{search}{detail}</> : <>
        <PurchaseHistory organizationId={organizationId} branchId={branchId} branches={branches} timezone={timezone}
          onSelect={(next) => { setMessage(''); setSelection(next); }}>{detail}</PurchaseHistory>
        {search}
      </>}
    </PurchaseLookup>
  </div>;
}
