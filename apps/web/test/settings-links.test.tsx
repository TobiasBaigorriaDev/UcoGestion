import { cleanup, render, screen, within } from '@testing-library/react';
import axe from 'axe-core';
import { afterEach, describe, expect, it } from 'vitest';

import { SettingsLinks } from '../src/features/identity/settings-links';

afterEach(cleanup);

describe('D09 settings hub', () => {
  it('gives the owner the team options and the advanced sections', async () => {
    const { container } = render(<SettingsLinks role="OWNER" />);
    const links = within(screen.getByRole('navigation', { name: 'Más ajustes' })).getAllByRole('link');
    expect(links.map(link => link.getAttribute('href'))).toEqual([
      '/workspace/users', '/workspace/payment-methods', '/workspace/expense-categories',
      '/workspace/offline', '/workspace/branches', '/workspace/cash-registers', '/workspace/audit',
    ]);
    expect((await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })).violations).toEqual([]);
  });

  it('does not offer administration to a cashier', () => {
    render(<SettingsLinks role="CASHIER" />);
    expect(screen.queryByRole('link', { name: /Usuarios/ })).toBeNull();
    expect(screen.queryByRole('link', { name: /Auditoría/ })).toBeNull();
    expect(screen.getByRole('link', { name: /Vender sin internet/ }).getAttribute('href')).toBe('/workspace/offline');
  });
});
