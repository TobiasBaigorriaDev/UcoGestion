import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { saleCodeFromId, subtractMoney, sumMoney } from '@uconext/shared';

import { sectionStyles as ui } from '../../components/section/section';
import { formatMoney, paymentMethodLabel } from '../../lib/format';
import { formatSaleQuantity } from '../../lib/format-stock-quantity';
import { loadSaleDetail } from '../sales/sales-api';
import { queryString } from './insights-api';
import styles from './reports-workspace.module.css';

/** What was sold in one receipt, at which price and how it was paid. */
export function ReportSaleDetail({ organizationId, saleId, branchId }: { organizationId: string; saleId: string; branchId: string }) {
  const detail = useQuery({ queryKey: ['sale-detail', organizationId, saleId], retry: false,
    queryFn: () => loadSaleDetail(organizationId, saleId) });
  const sale = detail.data;
  if (detail.isPending) return <p role="status" className={ui.note}>Cargando detalle…</p>;
  if (!sale) return <div className={styles.saleDetail}><p role="alert">No pudimos cargar el detalle de esta venta.</p>
    <div><button type="button" className={ui.secondary} onClick={() => void detail.refetch()}>Reintentar detalle</button></div></div>;
  const money = (value: string) => formatMoney(value, sale.currency);
  const discount = subtractMoney(sumMoney(sale.items.map(item => item.lineTotal)), sale.total);
  return <div className={styles.saleDetail} role="group" aria-label={`Detalle de la venta ${saleCodeFromId(saleId)}`}>
    <ul className={styles.saleLines} aria-label="Qué se vendió">{sale.items.map((item, index) => <li key={index}>
      <span>{item.name}</span>
      <span className={styles.saleQuantity}>{formatSaleQuantity(item.quantity.replace(/\.0+$/, ''))} × {money(item.unitPrice)}</span>
      <strong>{money(item.lineTotal)}</strong>
    </li>)}</ul>
    <dl className={styles.saleTotals}>
      {discount !== '0.00' && <div><dt>Descuento general</dt><dd>-{money(discount)}</dd></div>}
      <div className={styles.saleTotal}><dt>Total</dt><dd>{money(sale.total)}</dd></div>
      {sale.payments.map((payment, index) => <div key={index}><dt>{paymentMethodLabel(payment.method)}</dt>
        <dd>{money(payment.amount)}{payment.change !== '0.00' ? ` · Vuelto ${money(payment.change)}` : ''}</dd></div>)}
      {sale.onAccountAmount !== '0.00' && <div><dt>A cuenta</dt><dd>{money(sale.onAccountAmount)}</dd></div>}
    </dl>
    {sale.cancellation && <p className={styles.saleCancelled}><strong>Anulada:</strong> {sale.cancellation.reason}</p>}
    <div><Link className={ui.link} href={`/workspace/sales${queryString({ sale: saleId, branchId })}`}>Ver comprobante</Link></div>
  </div>;
}
