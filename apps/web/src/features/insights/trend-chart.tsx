import { useEffect, useId, useRef, useState } from 'react';
import { Money } from '@uconext/shared';

import { formatSaleQuantity } from '../../lib/format-stock-quantity';
import { formatDashboardAmount } from './dashboard-presentation';
import styles from './trend-chart.module.css';

export type TrendSeries = { id: string; name: string; values: readonly string[]; display: readonly string[] };
// Dark tones stay distinct against the report surface; patterns and the value table supplement color.
const seriesColors = ['#166534', '#1d4ed8', '#b45309', '#be123c', '#7e22ce', '#0e7490',
  '#4338ca', '#a16207', '#9d174d', '#0f766e', '#6d28d9', '#9a3412'];
const seriesPatterns = ['none', '10 5', '3 5', '14 4 3 4'];

export function chartStep(maximum: bigint, minimum: bigint): bigint {
  const target = (maximum + 3n) / 4n;
  let magnitude = minimum;
  while (magnitude * 10n < target) magnitude *= 10n;
  for (const factor of [1n, 2n, 5n, 10n]) {
    if (magnitude * factor >= target) return magnitude * factor;
  }
  return magnitude * 10n;
}

export function formatMoneyTick(cents: bigint): string {
  if (cents === 0n) return '0';
  if (cents >= 100_000n) return new Intl.NumberFormat('es-AR', {
    notation: 'compact', maximumFractionDigits: 1,
  }).format(cents / 100n);
  return formatDashboardAmount(`${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`);
}

const baseline = 204, rowHeight = 46, plotLeft = 84;

function quantityUnits(value: string): bigint {
  const [whole = '0', fraction = ''] = value.split('.');
  return BigInt(whole) * 1000n + BigInt(fraction.padEnd(3, '0'));
}

export function TrendChart({ title, values, labels, display, currency, fractional = false,
  headingLevel = 4, hideHeading = false, series }: { title: string; values: readonly string[];
  labels: readonly string[]; display: readonly string[]; currency?: string; fractional?: boolean;
  headingLevel?: 3 | 4; hideHeading?: boolean; series?: readonly TrendSeries[] }) {
  const gradient = useId();
  const plot = useRef<HTMLDivElement>(null);
  // Drawn at the width it really has, so the axis text keeps its size on a phone and on a wide card.
  const [width, setWidth] = useState(500);
  useEffect(() => {
    if (!plot.current || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(entries => {
      const measured = Math.round(entries[0]?.contentRect.width ?? 0);
      if (measured > 0) setWidth(Math.max(280, measured));
    });
    observer.observe(plot.current);
    return () => observer.disconnect();
  }, []);
  const Heading = headingLevel === 3 ? 'h3' : 'h4';
  const plotted = (series ?? [{ id: 'total', name: title, values, display }]).map((entry, index) => ({
    ...entry, color: seriesColors[index] ?? `hsl(${(index * 137.508) % 360} 65% 32%)`, pattern: seriesPatterns[index % seriesPatterns.length] ?? 'none',
    units: entry.values.map(value => fractional ? quantityUnits(value) : BigInt(Money.from(value).toString().replace('.', ''))),
  }));
  const units = plotted.flatMap(entry => entry.units);
  const maximum = units.reduce((max, value) => value > max ? value : max, 0n);
  const step = chartStep(maximum, currency || fractional ? 1n : 100n);
  const ceiling = step * 4n;
  const valueTicks = Array.from({ length: 5 }, (_, index) => {
    const amount = step * BigInt(4 - index);
    const label = currency ? formatMoneyTick(amount) : fractional
      ? formatSaleQuantity(`${amount / 1000n}.${String(amount % 1000n).padStart(3, '0')}`.replace(/\.0+$/, ''))
      : String(amount / 100n);
    return { y: baseline - (4 - index) * rowHeight, label };
  });
  const plotRight = width - 24, plotWidth = plotRight - plotLeft;
  // First and last dates always, evenly spaced ones between them, never closer than 72 units.
  const maximumGaps = Math.max(1, Math.min(9, Math.floor(plotWidth / 72)));
  const dateStep = Math.max(1, Math.ceil((labels.length - 1) / maximumGaps));
  const timeIndexes = labels.map((_, index) => index).filter(index => index === labels.length - 1
    || index % dateStep === 0 && labels.length - 1 - index >= dateStep);
  const positionOf = (index: number) => labels.length === 1 ? plotLeft + Math.round(plotWidth / 2)
    : plotLeft + Math.round(index * plotWidth / (labels.length - 1));
  const coordinates = (entry: typeof plotted[number]) => entry.units.map((value, index) => ({
    x: positionOf(index), y: baseline - Number(value * BigInt(rowHeight * 4) / ceiling),
  }));
  const peakSeries = plotted.find(entry => entry.units.includes(maximum));
  const peak = peakSeries?.display[peakSeries.units.indexOf(maximum)] ?? '0';
  return <section className={styles.chart} aria-label={title}>
    {hideHeading ? null : <Heading>{title}</Heading>}
    {series && maximum > 0n && <ul className={styles.legend} aria-label="Categorías del gráfico">{plotted.map(entry => <li key={entry.id}>
      <svg viewBox="0 0 40 12" aria-hidden="true" focusable="false"><line x1="2" y1="6" x2="38" y2="6"
        stroke={entry.color} strokeWidth="4" strokeDasharray={entry.pattern} /></svg><span>{entry.name}</span>
    </li>)}</ul>}
    <div ref={plot} className={styles.chartPlot}>
      {maximum === 0n ? <p className={styles.empty}>Sin movimientos en este período.</p> : <>
      <p className={styles.chartPeak}>Máximo: {peak}</p>
      <svg viewBox={`0 0 ${width} 236`} aria-hidden="true" focusable="false">
        {series ? null : <defs><linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={seriesColors[0]} stopOpacity=".24" /><stop offset="1" stopColor={seriesColors[0]} stopOpacity=".02" />
        </linearGradient></defs>}
        {valueTicks.map(tick => <g key={tick.y}>
          <line x1={plotLeft} y1={tick.y} x2={plotRight} y2={tick.y} className={styles.chartGridLine} />
          <text data-axis="value" x={plotLeft - 10} y={tick.y + 4} textAnchor="end" className={styles.chartTick}>{tick.label}</text>
        </g>)}
        {plotted.map(entry => { const points = coordinates(entry); const first = points[0], last = points.at(-1); return <g key={entry.id}>
          {!series && first && last && points.length > 1 ? <path fill={`url(#${gradient})`}
            d={`M${first.x},${baseline} ${points.map(point => `L${point.x},${point.y}`).join(' ')} L${last.x},${baseline} Z`} /> : null}
          <polyline points={points.map(point => `${point.x},${point.y}`).join(' ')}
            stroke={entry.color} strokeDasharray={series ? entry.pattern : undefined} className={styles.chartLine} />
          {last ? <circle cx={last.x} cy={last.y} r="5" fill={entry.color} className={styles.chartPoint} /> : null}
        </g>; })}
        {timeIndexes.map(index => <text key={index} data-axis="time" x={positionOf(index)}
          y="228" textAnchor="middle" className={styles.chartTick}>{formatChartDate(labels[index] ?? '')}</text>)}
      </svg></>}
    </div>
    {maximum === 0n ? null : <details className={styles.chartDetails}><summary>Ver valores {labels[0]?.includes('T') ? 'por hora' : 'diarios'}</summary>
      <table><thead><tr><th scope="col">{labels[0]?.includes('T') ? 'Hora' : 'Día'}</th>
        {plotted.map(entry => <th scope="col" key={entry.id}>{entry.name}</th>)}</tr></thead>
        <tbody>{labels.map((label, index) => <tr key={label}><th scope="row"><time dateTime={label}>
          {formatChartDate(label)}</time></th>{plotted.map(entry => <td key={entry.id}>{entry.display[index]}</td>)}</tr>)}</tbody></table>
    </details>}
  </section>;
}

function formatChartDate(date: string): string {
  if (date.includes('T')) return `${date.slice(11)} h`;
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('es-AR', {
    timeZone: 'UTC', day: 'numeric', month: 'short' });
}
