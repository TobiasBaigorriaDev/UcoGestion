import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { FirstSteps } from '../src/features/insights/first-steps';

afterEach(cleanup);
const show = (state: { products: number; sales: number; open: boolean }, role: 'OWNER' | 'ADMIN' | 'CASHIER' = 'OWNER') => {
  const loadProgress = vi.fn().mockResolvedValue({ hasProduct: state.products > 0, hasSale: state.sales > 0, cashOpen: state.open });
  const view = render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <FirstSteps organizationId="o" branchId="b" role={role} loadProgress={loadProgress} /></QueryClientProvider>);
  return { ...view, loadProgress };
};

describe('D09 first steps', () => {
  it('guides a new business through product, cash and first sale', async () => {
    const { container } = show({ products: 0, sales: 0, open: false });
    const steps = within(await screen.findByRole('region', { name: 'Primeros pasos' }));
    expect(steps.getAllByRole('listitem')).toHaveLength(3);
    expect(steps.getAllByRole('link').map(link => [link.textContent, link.getAttribute('href')])).toEqual([
      ['Cargá tu primer producto', '/workspace/catalog'], ['Abrí la caja', '/workspace/cash-sessions'],
      ['Hacé tu primera venta', '/workspace/pos'],
    ]);
    expect((await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })).violations).toEqual([]);
  });

  it('marks finished steps in text, not only by colour', async () => {
    show({ products: 3, sales: 0, open: true });
    const steps = within(await screen.findByRole('region', { name: 'Primeros pasos' }));
    expect(steps.getAllByText('Listo')).toHaveLength(2);
    expect(steps.getAllByRole('link').map(link => link.textContent)).toEqual(['Hacé tu primera venta']);
  });

  it('disappears after the first sale and never asks on behalf of a cashier', async () => {
    const { loadProgress } = show({ products: 3, sales: 1, open: false });
    await waitFor(() => expect(loadProgress).toHaveBeenCalledWith('o', 'b'));
    expect(screen.queryByRole('region', { name: 'Primeros pasos' })).toBeNull();
    cleanup();
    const cashier = show({ products: 0, sales: 0, open: false }, 'CASHIER');
    expect(cashier.loadProgress).not.toHaveBeenCalled();
    expect(screen.queryByRole('region', { name: 'Primeros pasos' })).toBeNull();
  });
});
