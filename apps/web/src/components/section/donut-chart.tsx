import { sumMoney } from '@uconext/shared';

import { formatMoney } from '../../lib/format';
import styles from './charts.module.css';

export type DonutSlice = Readonly<{ id: string; label: string; amount: string }>;

const colors = ['#166534', '#8f7ccb', '#f0b168', '#5f97d3', '#84c5a8', '#c96f86', '#4f9da6', '#a89150'];
const restColor = '#a3aa9d';
const cents = (amount: string) => BigInt(amount.replace('.', ''));

/** Share of each canonical amount in tenths of a percent. Rounding is carried over, so the ring always closes. */
export function donutShares(amounts: readonly string[]): number[] {
  const units = amounts.map(cents);
  const total = units.reduce((sum, unit) => sum + unit, 0n);
  if (total <= 0n) return units.map(() => 0);
  let running = 0n, drawn = 0;
  return units.map(unit => {
    running += unit;
    const end = Number(running * 1000n / total);
    const share = end - drawn;
    drawn = end;
    return share;
  });
}

/** Ring plus legend. The legend carries every name and amount, so the ring itself is decorative. */
export function DonutChart({ label, slices, currency, caption, compact = false }: {
  label: string; slices: readonly DonutSlice[]; currency: string; caption?: readonly [string, string]; compact?: boolean;
}) {
  const ordered = slices.filter(slice => cents(slice.amount) > 0n)
    .sort((left, right) => cents(left.amount) < cents(right.amount) ? 1 : -1);
  const shown = ordered.length > colors.length ? [...ordered.slice(0, colors.length - 1),
    { id: 'rest', label: 'Otros', amount: sumMoney(ordered.slice(colors.length - 1).map(slice => slice.amount)) }] : ordered;
  const shares = donutShares(shown.map(slice => slice.amount));
  const starts = shares.map((_, index) => shares.slice(0, index).reduce((sum, share) => sum + share, 0));
  const color = (slice: DonutSlice, index: number) => slice.id === 'rest' ? restColor : colors[index] ?? restColor;
  return <div className={styles.donut} data-compact={compact}>
    <div className={styles.ring}>
      <svg viewBox="0 0 120 120" aria-hidden="true" focusable="false">
        <circle cx="60" cy="60" r="50" className={styles.ringTrack} />
        {shown.map((slice, index) => <circle key={slice.id} cx="60" cy="60" r="50" pathLength={1000} transform="rotate(-90 60 60)"
          stroke={color(slice, index)} strokeDasharray={`${shares[index] ?? 0} ${1000 - (shares[index] ?? 0)}`}
          strokeDashoffset={-(starts[index] ?? 0)} className={styles.ringSlice} />)}
      </svg>
      {caption ? <p><strong>{caption[0]}</strong><span>{caption[1]}</span></p> : null}
    </div>
    <ul className={styles.donutLegend} aria-label={label}>{shown.map((slice, index) => <li key={slice.id}>
      <svg viewBox="0 0 10 10" aria-hidden="true" focusable="false"><rect width="10" height="10" rx="3" fill={color(slice, index)} /></svg>
      <span>{slice.label}</span><strong>{formatMoney(slice.amount, currency)}</strong>
    </li>)}</ul>
  </div>;
}
