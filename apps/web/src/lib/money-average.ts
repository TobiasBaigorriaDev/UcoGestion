import { Money } from '@uconext/shared';

/** Mean of a canonical amount over a whole count, HALF_UP to cents. Null when there is nothing to average. */
export function averageMoney(total: string, count: number): string | null {
  if (!Number.isSafeInteger(count) || count <= 0) return null;
  const cents = BigInt(Money.from(total).toString().replace('.', ''));
  const divisor = BigInt(count);
  const size = ((cents < 0n ? -cents : cents) * 2n + divisor) / (divisor * 2n);
  const digits = size.toString().padStart(3, '0');
  return `${cents < 0n && size > 0n ? '-' : ''}${digits.slice(0, -2)}.${digits.slice(-2)}`;
}
