import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DonutChart, donutShares } from '../src/components/section/donut-chart.js';
import { Choices, InitialsAvatar, Metrics, Pill, RowMenu } from '../src/components/section/section.js';
import { usagePercent } from '../src/components/section/usage-bar.js';
import { averageMoney } from '../src/lib/money-average.js';

afterEach(cleanup);

describe('D11 shared section components', () => {
  it('averages exactly with HALF_UP and never divides by zero', () => {
    expect(averageMoney('100.00', 3)).toBe('33.33');
    expect(averageMoney('0.05', 2)).toBe('0.03');
    expect(averageMoney('9007199254740993.00', 1)).toBe('9007199254740993.00');
    expect(averageMoney('10.00', 0)).toBeNull();
    fc.assert(fc.property(fc.integer({ min: 0, max: 100_000_000 }), fc.integer({ min: 1, max: 500 }), (cents, count) => {
      const amount = `${Math.trunc(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
      const mean = BigInt((averageMoney(amount, count) ?? '').replace('.', ''));
      const error = (mean * BigInt(count) - BigInt(cents)) * 2n;
      expect(error <= BigInt(count) && error > -BigInt(count)).toBe(true);
    }));
  });

  it('closes the ring for any set of amounts', () => {
    expect(donutShares(['0.00'])).toEqual([0]);
    fc.assert(fc.property(fc.array(fc.integer({ min: 1, max: 1_000_000 }), { minLength: 1, maxLength: 12 }), values => {
      const shares = donutShares(values.map(value => `${value}.00`));
      expect(shares.reduce((sum, share) => sum + share, 0)).toBe(1000);
      expect(shares.every(share => share >= 0)).toBe(true);
    }));
  });

  it('measures how much of a limit is used, also without a limit', () => {
    expect(usagePercent('2000.00', '6000.00')).toBe(33);
    expect(usagePercent('5000.00', '5000.00')).toBe(100);
    expect(usagePercent('7000.00', '5000.00')).toBe(100);
    expect(usagePercent('0.00', '0.00')).toBe(0);
    expect(usagePercent('1.00', '0.00')).toBe(100);
  });

  it('names every slice in the legend from larger to smaller and groups the long tail', () => {
    const { container } = render(<DonutChart label="Por categoría" currency="ARS"
      slices={Array.from({ length: 10 }, (_, index) => ({ id: String(index), label: `C${index}`, amount: `${index}.00` }))} />);
    const rows = screen.getAllByRole('listitem').map(item => item.textContent);
    expect(rows[0]).toContain('C9');
    expect(rows).toHaveLength(8);
    expect(rows.at(-1)).toContain('Otros');
    expect(rows.at(-1)).toContain('$ 3,00');
    expect(container.querySelectorAll('circle')).toHaveLength(9);
  });

  it('opens the row menu, closes it on selection, Escape or outside click and returns focus', async () => {
    const action = vi.fn();
    const { container } = render(<><RowMenu label="Más acciones de Ana"><button type="button" onClick={action}>Editar</button></RowMenu><p>Fuera</p></>);
    const trigger = screen.getByRole('button', { name: 'Más acciones de Ana' });
    expect(screen.queryByRole('button', { name: 'Editar' })).toBeNull();
    await userEvent.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect((await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })).violations).toEqual([]);
    await userEvent.click(screen.getByRole('button', { name: 'Editar' }));
    expect(action).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Editar' })).toBeNull();
    await userEvent.click(trigger);
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('button', { name: 'Editar' })).toBeNull();
    expect(document.activeElement).toBe(trigger);
    await userEvent.click(trigger);
    fireEvent.pointerDown(screen.getByText('Fuera'));
    expect(screen.queryByRole('button', { name: 'Editar' })).toBeNull();
  });

  it('announces the current choice and reads metrics as term and value', async () => {
    const change = vi.fn();
    const { container } = render(<>
      <Choices label="Filtrar" value="a" options={[{ value: 'a', label: 'Activos' }, { value: 'b', label: 'Con deuda' }]} onChange={change} />
      <Metrics label="Resumen" strip items={[{ label: 'Total por cobrar', value: '$ 10,00', tone: 'primary', icon: 'card' }]} />
      <InitialsAvatar name="María de los López" /><Pill tone="success">Disponible</Pill></>);
    expect(screen.getByRole('button', { name: 'Activos' }).getAttribute('aria-pressed')).toBe('true');
    await userEvent.click(screen.getByRole('button', { name: 'Con deuda' }));
    expect(change).toHaveBeenCalledWith('b');
    expect(screen.getByText('Total por cobrar').nextElementSibling?.textContent).toBe('$ 10,00');
    expect(screen.getByText('ML')).toBeTruthy();
    expect((await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })).violations).toEqual([]);
  });
});
