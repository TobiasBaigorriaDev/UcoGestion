import styles from './charts.module.css';

/** Share of a limit already used, in whole percent. Exact over canonical amounts; only bar geometry leaves this function. */
export function usagePercent(used: string, limit: string): number {
  const current = BigInt(used.replace('.', ''));
  const total = BigInt(limit.replace('.', ''));
  if (current <= 0n) return 0;
  if (total <= 0n) return 100;
  const percent = current * 100n / total;
  return percent > 100n ? 100 : Number(percent);
}

export function UsageBar({ percent }: { percent: number }) {
  return <svg className={styles.usage} viewBox="0 0 100 5" preserveAspectRatio="none" aria-hidden="true" focusable="false"
    data-level={percent >= 100 ? 'full' : percent >= 80 ? 'high' : 'normal'}>
    <rect width="100" height="5" /><rect width={percent} height="5" />
  </svg>;
}
