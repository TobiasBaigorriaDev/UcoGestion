'use client';

import { formatMoney, paymentMethodLabel } from '../../lib/format';
import { formatStockQuantity } from '../../lib/format-stock-quantity';
import { OrganizationTime } from '../../components/organization-time';

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';

import { ErrorSummary } from '../../components/error-summary';
import { ApiProblemError } from '../../lib/api/client';

import { cancelPurchase, loadPurchase, payPurchase, type PurchaseDetail } from './purchases-api';
import styles from '../identity/management.module.css';
import { ConfirmAction } from '../../components/confirm-action';
import { Pill, sectionStyles as ui } from '../../components/section/section';
import { purchaseStatus, type PurchaseSelection } from './purchase-history';
import workspaceStyles from './purchase-workspace.module.css';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function PurchaseLookup({ organizationId, branchId, role, paymentMethods, sessions,
  selection = null, ready = true, children = (search, detail) => <>{search}{detail}</>, onChanged, onLoad = loadPurchase, onPay = payPurchase, onCancel = cancelPurchase }: {
  organizationId: string; branchId: string; role: 'OWNER' | 'ADMIN' | 'EMPLOYEE';
  paymentMethods: readonly string[];
  sessions: readonly { id: string; deviceId: string; registerName: string }[];
  /** Purchase picked in the history; a new object reloads it even when the id repeats. */
  selection?: PurchaseSelection | null;
  /** False while payment methods and cash shifts are unknown, so no action shows with missing options. */
  ready?: boolean;
  /** Places the search form and the open detail in the page. */
  children?: (search: ReactNode, detail: ReactNode) => ReactNode;
  onChanged?: () => void;
  onLoad?: typeof loadPurchase; onPay?: typeof payPurchase; onCancel?: typeof cancelPurchase;
}) {
  const [typedId, setTypedId] = useState('');
  const [purchase, setPurchase] = useState<PurchaseDetail | null>(null);
  const [reason, setReason] = useState('');
  const [method, setMethod] = useState('');
  const [sessionId, setSessionId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiProblemError | null>(null);
  const key = useRef<string | null>(null);
  const detailRegion = useRef<HTMLElement>(null);
  const selectedSession = sessions.find((session) => session.id === sessionId);
  const needsCashOnCancel = purchase?.payment?.method === 'CASH';
  const owner = role === 'OWNER' || role === 'ADMIN';
  const canOperate = owner && purchase?.branchId === branchId;
  const wantedField = useRef<string | null>(null);
  useEffect(() => {
    if (!purchase?.id || !ready) return;
    const field = wantedField.current ? document.getElementById(wantedField.current) : null;
    wantedField.current = null;
    (field ?? detailRegion.current)?.focus();
  }, [purchase?.id, ready]);
  useEffect(() => {
    setReason(''); setMethod(''); setSessionId(''); key.current = null;
    if (!selection) { setPurchase(null); setTypedId(''); return; }
    let active = true;
    wantedField.current = selection.focus ? `purchase-${selection.focus === 'pay' ? 'pay-method' : 'cancel-reason'}` : null;
    setTypedId(''); setPurchase(null); setError(null); setBusy(true);
    void onLoad(organizationId, selection.id).then(result => {
      if (active) setPurchase(result);
    }).catch(cause => { if (active) setError(cause instanceof ApiProblemError ? cause
      : new ApiProblemError({ status: 0, code: 'PURCHASE_LOOKUP_FAILED',
        message: 'No pudimos cargar la compra. Intentá nuevamente.' }));
    }).finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [organizationId, selection, onLoad]);
  function problem(cause: unknown): ApiProblemError {
    return cause instanceof ApiProblemError ? cause : new ApiProblemError({ status: 0,
      code: 'PURCHASE_LOOKUP_FAILED', message: 'No pudimos completar la operación. Intentá nuevamente.' });
  }
  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(null); setPurchase(null); key.current = null; wantedField.current = null;
    if (!uuid.test(typedId.trim())) {
      setError(new ApiProblemError({ status: 400, code: 'PURCHASE_ID_INVALID',
        message: 'Ingresá un ID de compra válido.' }));
      return;
    }
    setBusy(true);
    try {
      const result = await onLoad(organizationId, typedId.trim());
      if (result.branchId !== branchId && !owner) {
        setError(new ApiProblemError({ status: 403, code: 'PURCHASE_BRANCH_MISMATCH',
          message: 'La compra pertenece a otra sucursal. Seleccioná esa sucursal para consultarla.' }));
      } else setPurchase(result);
    } catch (cause) { setError(problem(cause)); }
    finally { setBusy(false); }
  }
  async function performPay() {
    if (!purchase || purchase.status !== 'PENDING_PAYMENT' || !canOperate || !method
      || method === 'CASH' && !selectedSession) return;
    setBusy(true); setError(null);
    const operationKey = key.current ?? crypto.randomUUID(); key.current = operationKey;
    try {
      await onPay(organizationId, purchase.id, { method, amount: purchase.total,
        ...(method === 'CASH' && selectedSession
          ? { cashSessionId: selectedSession.id, deviceId: selectedSession.deviceId } : {}) }, operationKey);
      onChanged?.();
      setPurchase(await onLoad(organizationId, purchase.id)); key.current = null;
    } catch (cause) { setError(problem(cause)); }
    finally { setBusy(false); }
  }
  async function performCancel() {
    if (!purchase || !canOperate || purchase.status === 'CANCELLED' || !reason.trim()
      || needsCashOnCancel && !selectedSession) return;
    setBusy(true); setError(null);
    const operationKey = key.current ?? crypto.randomUUID(); key.current = operationKey;
    try {
      await onCancel(organizationId, purchase.id, { reason: reason.trim(),
        ...(needsCashOnCancel && selectedSession
          ? { cashSessionId: selectedSession.id, deviceId: selectedSession.deviceId } : {}) }, operationKey);
      onChanged?.();
      setPurchase(await onLoad(organizationId, purchase.id)); key.current = null; setReason('');
    } catch (cause) { setError(problem(cause)); }
    finally { setBusy(false); }
  }
  const employee = role === 'EMPLOYEE';
  const form = <form className={`${styles.page} ${workspaceStyles.lookupForm}`} onSubmit={(event) => void search(event)}>
    <div><label htmlFor="purchase-id">ID de compra</label><input id="purchase-id" value={typedId}
      onChange={(event) => setTypedId(event.target.value)} autoComplete="off" /></div>
    <button type="submit" disabled={busy}>Consultar compra</button></form>;
  const searchCard = employee ? <section className={`${ui.card} ${ui.padded}`} aria-labelledby="purchase-lookup-heading">
    <h2 id="purchase-lookup-heading">Consultar una recepción</h2>{form}</section>
    : <details className={`${ui.card} ${ui.details}`}><summary>Buscar una compra por su ID</summary>
      <div className={ui.detailsBody}>{form}</div></details>;
  const state = purchase ? purchaseStatus(purchase.status) : null;
  const detail = <>
    {busy && !purchase ? <p role="status">Cargando compra…</p> : null}
    {error ? <ErrorSummary error={error} /> : null}
    {purchase && ready ? <section ref={detailRegion} tabIndex={-1}
      className={`${styles.page} ${ui.card} ${ui.padded} ${workspaceStyles.purchaseDetail}`} aria-label="Detalle de compra">
      <header className={workspaceStyles.detailHeader}>
        <div><h2>Detalle de compra</h2><p className={workspaceStyles.purchaseId}>ID {purchase.id}</p></div>
        {state ? <Pill tone={state.tone}>{state.label}</Pill> : null}
        <button type="button" className={styles.secondary} onClick={() => { setPurchase(null); setTypedId(''); setError(null); }}>Cerrar detalle</button>
      </header>
      <dl className={workspaceStyles.detailSummary}>
        <div><dt>Proveedor</dt><dd>{purchase.supplierName}</dd></div>
        <div><dt>Confirmada</dt><dd><OrganizationTime value={purchase.confirmedAt} /></dd></div>
        <div className={workspaceStyles.totalSummary}><dt>Total de la compra</dt>
          <dd>{formatMoney(purchase.total, purchase.currency)}</dd></div>
      </dl>
      {owner && purchase.branchId !== branchId ? <p role="status" className={workspaceStyles.detailNotice}>Seleccioná la sucursal de esta compra para pagarla o anularla.</p> : null}
      <section className={workspaceStyles.detailSection} aria-labelledby="purchase-items-heading">
        <h3 id="purchase-items-heading">Productos y costos de esta compra</h3>
        <ul className={workspaceStyles.itemList} aria-label="Productos de la compra">
          {purchase.items.map((item, index) => <li key={index}>
            <strong>{item.itemName}</strong>
            <span>{formatStockQuantity(item.quantity)} × {formatMoney(item.unitCost, purchase.currency)}</span>
            <span className={workspaceStyles.lineTotal}>{formatMoney(item.lineTotal, purchase.currency)}</span>
          </li>)}
        </ul>
      </section>
      {purchase.payment ? <section className={workspaceStyles.detailSection} aria-label="Pago histórico">
        <h3>Pago histórico</h3><dl className={workspaceStyles.paymentSummary}>
          <div><dt>Medio</dt><dd>{paymentMethodLabel(purchase.payment.method)}</dd></div>
          <div><dt>Importe</dt><dd>{formatMoney(purchase.payment.amount, purchase.currency)}</dd></div>
        </dl></section> : null}
      {purchase.cancellation ? <section className={workspaceStyles.detailSection} aria-label="Anulación registrada">
        <h3>Anulación registrada</h3><p role="status">{purchase.cancellation.reason}</p>
        <p><OrganizationTime value={purchase.cancellation.cancelledAt} /></p>
      </section> : null}
      {canOperate && purchase.status === 'PENDING_PAYMENT' && purchase.total === '0.00'
        ? <p role="status">Esta recepción tiene total cero y no admite un pago. Si se confirmó por error, podés anularla.</p>
        : null}
      {canOperate && purchase.status === 'PENDING_PAYMENT' && purchase.total !== '0.00' ? <section className={workspaceStyles.detailSection} aria-labelledby="purchase-pay-heading">
        <h3 id="purchase-pay-heading">Registrar pago</h3><div className={styles.fields}>
        <div><label htmlFor="purchase-pay-method">Medio de pago</label><select id="purchase-pay-method"
          value={method} onChange={(event) => { setMethod(event.target.value); key.current = null; }}>
          <option value="">Seleccioná un medio</option>{paymentMethods.map((entry) => <option key={entry} value={entry}>{paymentMethodLabel(entry)}</option>)}</select></div>
        {method === 'CASH' ? <div><label htmlFor="purchase-pay-session">Turno de caja</label>
          <select id="purchase-pay-session" value={sessionId} onChange={(event) => { setSessionId(event.target.value); key.current = null; }}>
            <option value="">Elegí un turno abierto</option>{sessions.map((entry) => <option key={entry.id} value={entry.id}>{entry.registerName}</option>)}</select>
          {!sessions.length ? <p role="alert">Abrí un turno de caja en esta sucursal para pagar en efectivo.</p> : null}</div> : null}
        <div><p>Pago exacto: {formatMoney(purchase.total, purchase.currency)}</p><button type="button"
          disabled={busy || !method || method === 'CASH' && !selectedSession} onClick={() => void performPay()}>
          {busy ? 'Pagando…' : 'Pagar compra'}</button></div></div></section> : null}
      {canOperate && purchase.status !== 'CANCELLED' ? <section className={`${workspaceStyles.detailSection} ${workspaceStyles.cancelSection}`}>
        <h3>Anulación total</h3><label htmlFor="purchase-cancel-reason">Motivo de anulación</label>
        <textarea id="purchase-cancel-reason" className={workspaceStyles.cancelReason}
          maxLength={500} value={reason}
          onChange={(event) => { setReason(event.target.value); key.current = null; }} />
        {needsCashOnCancel ? <><label htmlFor="purchase-return-session">Turno de caja para devolver el efectivo</label>
          <select id="purchase-return-session" value={sessionId} onChange={(event) => { setSessionId(event.target.value); key.current = null; }}>
            <option value="">Elegí un turno abierto</option>{sessions.map((entry) => <option key={entry.id} value={entry.id}>{entry.registerName}</option>)}</select>
          {!sessions.length ? <p role="alert">Abrí un turno de caja antes de devolver efectivo.</p> : null}</> : null}
        <ConfirmAction label="Anular compra" confirmLabel="Sí, anular la compra" busy={busy} busyLabel="Anulando…"
          disabled={!reason.trim() || needsCashOnCancel && !selectedSession} onConfirm={() => void performCancel()}>
          <p>Se descuenta del stock lo recibido{needsCashOnCancel ? ' y el efectivo pagado vuelve a la caja elegida' : ''}. La anulación queda registrada y no se puede deshacer.</p>
        </ConfirmAction></section> : null}
    </section> : null}
  </>;
  return children(searchCard, detail);
}
