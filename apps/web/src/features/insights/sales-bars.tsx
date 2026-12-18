'use client';

import { useRef, useState, type KeyboardEvent } from 'react';
import { Money } from '@uconext/shared';

import { formatMoney } from '../../lib/format';
import type { SaleTrends } from '../sales/sales-api';
import { chartStep, formatMoneyTick } from './trend-chart';
import styles from './sales-bars.module.css';

type Point = SaleTrends['points'][number];

const cents = (amount: string) => BigInt(Money.from(amount).toString().replace('.', ''));
const dayLabel = (date: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('es-AR', { timeZone: 'UTC', ...options }).format(new Date(`${date}T00:00:00Z`));
const fullLabel = (point: Point) => point.hour === undefined
  ? dayLabel(point.date, { weekday: 'short', day: 'numeric', month: 'short' }) : `${point.hour} h`;

/** Shop hours stay on screen; earlier or later hours appear only when something was sold. */
function visiblePoints(points: readonly Point[]): readonly Point[] {
  const sold = points.flatMap(point => point.hour !== undefined && point.count > 0 ? [point.hour] : []);
  const first = Math.min(8, ...sold), last = Math.max(20, ...sold);
  return points.filter(point => point.hour === undefined || (point.hour >= first && point.hour <= last));
}

/** Sales per day or hour: one bar stands out, the best one until another is chosen. */
export function SalesBars({ points, currency }: { points: readonly Point[]; currency?: string | undefined }) {
  const [chosen, setChosen] = useState<string | null>(null);
  const group = useRef<HTMLDivElement>(null);
  const bars = visiblePoints(points).map(point => ({ ...point, id: `${point.date}:${point.hour ?? ''}`, units: cents(point.amount) }));
  const maximum = bars.reduce((max, bar) => bar.units > max ? bar.units : max, 0n);
  if (maximum === 0n) return <p className={styles.empty}>Sin ventas en este período.</p>;
  const hourly = bars[0]?.hour !== undefined;
  // Only the steps the best bar needs, so the plot has no empty upper half.
  const step = chartStep(maximum, 1n), steps = Number((maximum + step - 1n) / step);
  const ceiling = step * BigInt(steps);
  const best = bars.findIndex(bar => bar.units === maximum);
  const chosenIndex = bars.findIndex(bar => bar.id === chosen);
  const selected = chosenIndex < 0 ? best : chosenIndex;
  const describe = (bar: typeof bars[number]) => `${fullLabel(bar)}: ${formatMoney(bar.amount, currency)} · ${bar.count === 1 ? '1 venta' : `${bar.count} ventas`}`;
  const shown = bars[selected];
  // Labels would collide on a phone with a full month or a full day.
  const every = Math.ceil(bars.length / 7);

  function move(event: KeyboardEvent<HTMLDivElement>) {
    const target = { ArrowRight: selected + 1, ArrowLeft: selected - 1, Home: 0, End: bars.length - 1 }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    const next = Math.max(0, Math.min(bars.length - 1, target));
    setChosen(bars[next]?.id ?? null);
    group.current?.querySelectorAll('button')[next]?.focus();
  }

  return <div className={styles.chart}>
    {/* Each bar already announces this text; repeating it would read it twice. */}
    <p className={styles.selected} data-selected-sales aria-hidden="true">{chosenIndex < 0 ? (hourly ? 'Mejor hora · ' : 'Mejor día · ') : ''}{shown ? describe(shown) : ''}</p>
    <div className={styles.plot}>
      <div className={styles.scale} aria-hidden="true">{Array.from({ length: steps + 1 }, (_, index) => <span key={index}>{formatMoneyTick(step * BigInt(steps - index))}</span>)}</div>
      <div ref={group} className={styles.bars} role="group" aria-label={`Ventas por ${hourly ? 'hora' : 'día'}. Usá las flechas para recorrerlas.`} onKeyDown={move}
        style={{ backgroundSize: `100% ${100 / steps}%` }}>
        {bars.map((bar, index) => <button key={bar.id} type="button" aria-label={describe(bar)} aria-pressed={index === selected} tabIndex={index === selected ? 0 : -1}
          onClick={() => setChosen(bar.id)} onPointerEnter={event => { if (event.pointerType === 'mouse') setChosen(bar.id); }}>
          <span style={{ height: `${Number(bar.units * 1000n / ceiling) / 10}%` }} data-empty={bar.units === 0n || undefined} />
        </button>)}
      </div>
      <div className={styles.labels} aria-hidden="true">{bars.map((bar, index) => <span key={bar.id}>{index % every ? '' : bar.hour !== undefined ? bar.hour
        : bars.length <= 7 ? dayLabel(bar.date, { weekday: 'short' }) : dayLabel(bar.date, { day: 'numeric' })}</span>)}</div>
    </div>
    <details className={styles.values}><summary>Ver valores</summary>
      <table><thead><tr><th scope="col">{hourly ? 'Hora' : 'Día'}</th><th scope="col">Ventas</th><th scope="col">Importe</th></tr></thead>
        <tbody>{bars.map(bar => <tr key={bar.id}><th scope="row">{fullLabel(bar)}</th><td>{bar.count}</td><td>{formatMoney(bar.amount, currency)}</td></tr>)}</tbody></table>
    </details>
  </div>;
}
