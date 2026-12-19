'use client';

import { useState } from 'react';

import type { CatalogReadData } from '../catalog/catalog-read';
import { useCart } from './pos-cart';
import { PosCheckout } from './pos-checkout';
import type { SaleConfirmation } from './sales-api';
import { ReceiptActions } from './receipt-actions';
import { SaleConfirmation as ConfirmedSale } from './sale-confirmation';
import styles from './pos.module.css';
import { formatMoney } from '../../lib/format';

type CounterProps = {
  organizationId: string; branchId: string;
  role: 'OWNER' | 'ADMIN' | 'CASHIER' | 'EMPLOYEE';
  items: CatalogReadData['items'];
  categories?: CatalogReadData['categories'];
};

function SaleCounter({ organizationId, branchId, role, items, categories = [], onConfirmed }: CounterProps & {
  onConfirmed: (sale: SaleConfirmation) => void;
}) {
  const cart = useCart(items);
  return <PosCheckout organizationId={organizationId} branchId={branchId} role={role}
    lines={cart.valid ? cart.lines : []} items={items} cart={cart} categories={categories} onConfirmed={onConfirmed} />;
}

export function PosOnline(props: CounterProps) {
  const [sale, setSale] = useState<SaleConfirmation | null>(null);
  const [revision, setRevision] = useState(0);
  const confirmed = (value: SaleConfirmation) => {
    setSale(value); setRevision((current) => current + 1);
  };
  return <section className={`${styles.page} ${styles.online}`}>
    <header className={styles.posHeader}><h1>Mostrador</h1></header>
    {sale ? <ConfirmedSale saleId={sale.id} total={sale.total}>
      {typeof sale.receipt.onAccountAmount === 'string' && sale.receipt.onAccountAmount !== '0.00' ? <p>A cuenta del cliente: {formatMoney(sale.receipt.onAccountAmount, String(sale.receipt.currency ?? 'ARS'))}</p> : null}
      <ReceiptActions organizationId={props.organizationId} saleId={sale.id} />
    </ConfirmedSale> : null}
    <SaleCounter key={revision} {...props} onConfirmed={confirmed} />
  </section>;
}
