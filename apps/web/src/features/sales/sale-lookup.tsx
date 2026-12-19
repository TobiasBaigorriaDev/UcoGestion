'use client';

import { formatMoney, paymentMethodLabel } from '../../lib/format';
import { formatStockQuantity } from '../../lib/format-stock-quantity';
import { OrganizationTime } from '../../components/organization-time';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { saleCodeFromId, saleCodeLookup } from '@uconext/shared';

import { ErrorSummary } from '../../components/error-summary';
import { ApiProblemError } from '../../lib/api/client';
import { cancelSale, loadCheckoutContext, loadSaleDetail } from './sales-api';
import { ReceiptActions } from './receipt-actions';
import { SaleHistory } from './sale-history';
import { NavIcon } from '../../components/nav-icons';
import { PageHeader, Pill, sectionStyles as ui } from '../../components/section/section';
import historyStyles from './sale-history.module.css';
import styles from './pos.module.css';
import { ConfirmAction } from '../../components/confirm-action';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function SaleLookup({ organizationId, branchId, role, branches = [], timezone = 'UTC', initialSaleId = '' }: {
  organizationId: string; branchId: string;
  role: 'OWNER' | 'ADMIN' | 'CASHIER' | 'EMPLOYEE';
  branches?: readonly { id: string; name: string }[]; timezone?: string; initialSaleId?: string | undefined;
}) {
  return <SaleLookupWorkspace key={`${organizationId}:${branchId}:${role}:${initialSaleId}`}
    organizationId={organizationId} branchId={branchId} role={role}
    branches={branches} timezone={timezone} initialSaleId={initialSaleId} />;
}

function SaleLookupWorkspace({ organizationId, branchId, role, branches, timezone, initialSaleId }: {
  organizationId: string; branchId: string; role: 'OWNER' | 'ADMIN' | 'CASHIER' | 'EMPLOYEE';
  branches: readonly { id: string; name: string }[]; timezone: string; initialSaleId: string;
}) {
  const [typedId, setTypedId] = useState('');
  const [id, setId] = useState(uuid.test(initialSaleId) ? initialSaleId : '');
  const [reason, setReason] = useState('');
  const [sessionId, setSessionId] = useState('');
  const [error, setError] = useState<ApiProblemError | null>(null);
  const [busy, setBusy] = useState(false);
  const key = useRef<string | null>(null);
  const queryClient = useQueryClient();
  const detail = useQuery({ queryKey: ['sale-detail', organizationId, id, branchId, role],
    queryFn: () => loadSaleDetail(organizationId, id), enabled: !!id, retry: false });
  const sale = detail.data ?? null;
  const detailRegion = useRef<HTMLElement>(null);
  const wantsCancel = useRef(false);
  useEffect(() => {
    if (!sale?.id) return;
    const reasonField = wantsCancel.current ? document.getElementById('sale-cancel-reason') : null;
    wantsCancel.current = false;
    (reasonField ?? detailRegion.current)?.focus();
  }, [sale?.id]);
  const needsCash = sale?.payments.some((payment) => payment.method === 'CASH') ?? false;
  const sessions = useQuery({ queryKey: ['sale-checkout-context', organizationId, branchId],
    queryFn: () => loadCheckoutContext(organizationId, branchId),
    enabled: !!sale?.canCancel && needsCash });
  const selected = sessions.data?.sessions.find((session) => session.id === sessionId)
    ?? sessions.data?.sessions[0];
  const canCancel = (role === 'OWNER' || role === 'ADMIN') && !!sale?.canCancel;
  const problem = (cause: unknown) => cause instanceof ApiProblemError ? cause
    : new ApiProblemError({ status: 0, code: 'SALE_LOOKUP_FAILED',
      message: 'No pudimos completar la consulta. Intentá nuevamente.' });
  const search = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setError(null); setReason(''); key.current = null; wantsCancel.current = false;
    if (!uuid.test(typedId.trim()) && !saleCodeLookup(typedId)) {
      setError(new ApiProblemError({ status: 400, code: 'SALE_ID_INVALID',
        message: 'Ingresá los 12 caracteres del comprobante o un ID de venta anterior completo.' }));
      return;
    }
    setId(typedId.trim());
  };
  async function cancel() {
    if (!sale || !canCancel || !reason.trim() || (needsCash && !selected)) return;
    setBusy(true); setError(null);
    const currentKey = key.current ?? crypto.randomUUID(); key.current = currentKey;
    try {
      await cancelSale(organizationId, sale.id, { reason: reason.trim(),
        ...(needsCash && selected ? { cashSessionId: selected.id, deviceId: selected.deviceId } : {}) }, currentKey);
      key.current = null; setReason('');
      await queryClient.invalidateQueries({ queryKey: ['sale-detail', organizationId] });
      await queryClient.invalidateQueries({ queryKey: ['sale-history', organizationId] });
      await queryClient.invalidateQueries({ queryKey: ['sale-trends', organizationId] });
      await queryClient.invalidateQueries({ queryKey: ['customer-account', organizationId] });
      await queryClient.invalidateQueries({ queryKey: ['customers', organizationId] });
    } catch (cause) { setError(problem(cause)); }
    finally { setBusy(false); }
  }
  const lookup = <form className={historyStyles.lookup} role="search" aria-label="Buscar una venta" onSubmit={search}>
    <div className={ui.search}>
      <label htmlFor="sale-id" className={ui.hidden}>ID de venta</label>
      <p id="sale-id-help" className={ui.hidden}>Ingresá los 12 caracteres del ID de venta que aparece en el comprobante no fiscal. Si vendiste sin conexión, sincronizá primero la venta.</p>
      <NavIcon name="search" className={ui.searchIcon} />
      <input id="sale-id" type="search" aria-describedby="sale-id-help" value={typedId} placeholder="Buscar comprobante o venta…"
        onChange={(event) => setTypedId(event.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={36} />
    </div>
    {typedId.trim() ? <button type="submit" className={ui.secondary}>Consultar venta</button> : null}
  </form>;
  const result = <>
    {detail.isPending && id ? <p role="status">Cargando venta…</p> : null}
    {detail.error ? <ErrorSummary error={problem(detail.error)} /> : null}
    {error ? <ErrorSummary error={error} /> : null}
    {sale ? <section ref={detailRegion} tabIndex={-1} className={styles.panel} aria-labelledby="sale-detail-heading">
      <div className={`${ui.cardHeader} ${historyStyles.detailHeader}`}><h2 id="sale-detail-heading">Venta {saleCodeFromId(sale.id)}</h2>
        <button type="button" onClick={() => { setId(''); setTypedId(''); setError(null); }}>Cerrar detalle</button></div>
      <dl className={ui.definition}>
        <div><dt>Total</dt><dd>{formatMoney(sale.total, sale.currency)}</dd></div>
        <div><dt>Estado</dt><dd><Pill tone={sale.status === 'CANCELLED' ? 'danger' : 'success'}>{sale.status === 'CANCELLED' ? 'Anulada' : 'Confirmada'}</Pill></dd></div>
        <div><dt>Fecha</dt><dd><OrganizationTime value={sale.confirmedAt} /></dd></div>
      </dl>
      <h3>Ítems</h3><ul className={styles.detailList}>{sale.items.map((item, index) => <li key={index}>
        {item.name} · {formatStockQuantity(item.quantity)} × {formatMoney(item.unitPrice, sale.currency)} = {formatMoney(item.lineTotal, sale.currency)}</li>)}</ul>
      <h3>Pagos originales</h3><ul className={styles.detailList}>{sale.payments.map((payment, index) =>
        <li key={index}>{paymentMethodLabel(payment.method)}: {formatMoney(payment.amount, sale.currency)}{payment.change !== '0.00'
          ? ` · Vuelto ${formatMoney(payment.change, sale.currency)}` : ''}</li>)}</ul>
      {sale.onAccountAmount && sale.onAccountAmount !== '0.00' ? <p><strong>A cuenta en esta venta:</strong> {formatMoney(sale.onAccountAmount, sale.currency)}. Los cobros posteriores se consultan en Clientes.</p> : null}
      {sale.cancellation ? <p role="status"><strong>Anulación:</strong> {sale.cancellation.reason}
        {' · '}<OrganizationTime value={sale.cancellation.cancelledAt} /></p> : null}
      <ReceiptActions organizationId={organizationId} saleId={sale.id} />
      {canCancel ? <div className={styles.cancellation}>
        <h3>Anular venta</h3>
        <label htmlFor="sale-cancel-reason">Motivo de anulación</label>
        <textarea id="sale-cancel-reason" maxLength={500} value={reason}
          onChange={(event) => { setReason(event.target.value); key.current = null; }} />
        {needsCash ? <><label htmlFor="sale-refund-session">Sesión para reintegrar efectivo</label>
          <select id="sale-refund-session" value={selected?.id ?? ''}
            onChange={(event) => { setSessionId(event.target.value); key.current = null; }}>
            {sessions.data?.sessions.map((session) => <option key={session.id} value={session.id}>
              {session.registerName}</option>)}</select>
          {sessions.data && !sessions.data.sessions.length ? <p role="alert">Abrí una sesión válida en esta sucursal antes de reintegrar efectivo.</p> : null}
          {sessions.error ? <ErrorSummary error={problem(sessions.error)} /> : null}</> : null}
        <ConfirmAction label="Anular venta" confirmLabel="Sí, anular la venta" busy={busy} busyLabel="Anulando…"
          disabled={!reason.trim() || (needsCash && !selected)} onConfirm={() => void cancel()}>
          <p>Se repone el stock, se devuelve el efectivo cobrado desde la caja elegida y, si fue fiada, se descuenta la deuda. La anulación queda registrada y no se puede deshacer.</p>
        </ConfirmAction>
      </div> : null}
    </section> : null}
  </>;
  if (role === 'EMPLOYEE') return <div className={ui.page}>
    <PageHeader title="Ventas" subtitle="Consultá una venta por el código de su comprobante." />
    <div className={`${ui.card} ${ui.padded}`}>{lookup}</div>{result}
  </div>;
  return <div className={ui.page}>
    <SaleHistory organizationId={organizationId} branchId={branchId} branches={branches} timezone={timezone}
      canCancel={role === 'OWNER' || role === 'ADMIN'} search={lookup}
      onSelect={(saleId, cancelling = false) => {
        // Already open: the detail effect will not run again, so move focus here.
        if (saleId === sale?.id) { (cancelling ? document.getElementById('sale-cancel-reason') : detailRegion.current)?.focus(); return; }
        wantsCancel.current = cancelling;
        setId(saleId); setReason(''); setSessionId(''); setError(null); key.current = null; }}>{result}</SaleHistory>
  </div>;
}
