'use client';

import { useQuery } from '@tanstack/react-query';

import { loadCatalog } from '../catalog/catalog-read';
import { loadCheckoutContext, loadSaleHistory } from '../sales/sales-api';
import styles from './first-steps.module.css';

export type FirstStepsProgress = Readonly<{ hasProduct: boolean; cashOpen: boolean; hasSale: boolean }>;

async function loadFirstSteps(organizationId: string, branchId: string): Promise<FirstStepsProgress> {
  const sales = await loadSaleHistory(organizationId, branchId, {});
  if (sales.items.length) return { hasProduct: true, cashOpen: true, hasSale: true };
  const [catalog, checkout] = await Promise.all([loadCatalog(organizationId), loadCheckoutContext(organizationId, branchId)]);
  return { hasProduct: catalog.items.length > 0, cashOpen: checkout.sessions.length > 0, hasSale: false };
}

/** Shown to whoever sets the business up, until the first sale exists. */
export function FirstSteps({ organizationId, branchId, role, loadProgress = loadFirstSteps }: {
  organizationId: string; branchId: string | null; role: 'OWNER' | 'ADMIN' | 'CASHIER' | 'EMPLOYEE';
  loadProgress?: (organizationId: string, branchId: string) => Promise<FirstStepsProgress>;
}) {
  const manages = role === 'OWNER' || role === 'ADMIN';
  const progress = useQuery({ queryKey: ['first-steps', organizationId, branchId],
    queryFn: () => loadProgress(organizationId, branchId ?? ''), enabled: manages && !!branchId });
  // A failed check must not suggest steps that may already be done.
  if (!progress.data || progress.error || progress.data.hasSale) return null;
  const steps = [
    { href: '/workspace/catalog', label: 'Cargá tu primer producto', done: progress.data.hasProduct },
    { href: '/workspace/cash-sessions', label: 'Abrí la caja', done: progress.data.cashOpen },
    { href: '/workspace/pos', label: 'Hacé tu primera venta', done: false },
  ];
  return <section className={styles.panel} aria-labelledby="first-steps-heading">
    <h2 id="first-steps-heading">Primeros pasos</h2>
    <ol>{steps.map(step => <li key={step.href} data-done={step.done}>
      {step.done ? <><span>{step.label}</span> <strong>Listo</strong></> : <a href={step.href}>{step.label}</a>}
    </li>)}</ol>
  </section>;
}
