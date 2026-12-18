import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import axe from 'axe-core';

import { SalesBars } from '../src/features/insights/sales-bars';

afterEach(cleanup);

const week = [
  { date: '2026-10-05', amount: '62000.00', count: 8 }, { date: '2026-10-06', amount: '0.00', count: 0 },
  { date: '2026-10-07', amount: '128000.00', count: 16 }, { date: '2026-10-08', amount: '1500.50', count: 1 },
];
const shown = () => document.querySelector('[data-selected-sales]')?.textContent;

describe('gráfico de ventas', () => {
  it('destaca el día de más ventas y muestra el que se elige', async () => {
    const user = userEvent.setup();
    render(<SalesBars points={week} currency="ARS" />);
    const best = screen.getByRole('button', { name: /mié, 7 oct.*128\.000,00.*16 ventas/i });
    expect(best.getAttribute('aria-pressed')).toBe('true');
    expect(shown()).toMatch(/128\.000,00/);
    await user.click(screen.getByRole('button', { name: /lun, 5 oct/i }));
    expect(shown()).toMatch(/62\.000,00.*8 ventas/);
    expect(best.getAttribute('aria-pressed')).toBe('false');
  });
  it('usa una sola parada de teclado y recorre los días con las flechas', async () => {
    const user = userEvent.setup();
    render(<SalesBars points={week} currency="ARS" />);
    await user.tab();
    expect(document.activeElement?.getAttribute('aria-label')).toMatch(/mié, 7 oct/i);
    await user.keyboard('{ArrowRight}');
    expect(shown()).toMatch(/1\.500,50.*1 venta$/);
    await user.keyboard('{ArrowRight}{Home}');
    expect(shown()).toMatch(/62\.000,00/);
    await user.keyboard('{End}');
    expect(shown()).toMatch(/1\.500,50/);
    await user.tab();
    expect(document.activeElement?.tagName).toBe('SUMMARY');
  });
  it('muestra el horario comercial y agrega las horas con ventas fuera de él', () => {
    const points = Array.from({ length: 24 }, (_, hour) => ({ date: '2026-10-05', hour, amount: hour === 22 ? '500.00' : '0.00', count: hour === 22 ? 1 : 0 }));
    render(<SalesBars points={points} currency="ARS" />);
    const bars = within(screen.getByRole('group', { name: /ventas por hora/i })).getAllByRole('button');
    expect(bars).toHaveLength(15);
    expect(bars[0]?.getAttribute('aria-label')).toMatch(/8 h/);
    expect(bars.at(-1)?.getAttribute('aria-label')).toMatch(/22 h/);
  });
  it('ajusta la escala a la mejor barra, sin dejar medio gráfico vacío', () => {
    render(<SalesBars points={week} currency="ARS" />);
    const best = screen.getByRole('button', { name: /mié, 7 oct/i }).querySelector('span');
    expect(best?.style.height).toBe('85.3%');
  });
  it('sin ventas no dibuja barras', () => {
    render(<SalesBars points={week.map(point => ({ ...point, amount: '0.00', count: 0 }))} currency="ARS" />);
    expect(screen.getByText('Sin ventas en este período.')).toBeDefined();
    expect(screen.queryByRole('button')).toBeNull();
  });
  it('ofrece los valores en una tabla y cumple axe', async () => {
    const { container } = render(<SalesBars points={week} currency="ARS" />);
    expect(container.querySelectorAll('tbody tr')).toHaveLength(4);
    expect((await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })).violations).toEqual([]);
  });
});
