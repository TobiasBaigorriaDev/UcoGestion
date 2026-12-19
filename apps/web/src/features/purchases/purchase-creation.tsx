'use client';

import { useEffect, useRef, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useFieldArray, useForm } from 'react-hook-form';
import { z } from 'zod';

import { formatMoney, paymentMethodLabel } from '../../lib/format';
import { moneyInputHint, parseMoneyInput } from '../../lib/money-input';
import { sectionStyles as ui } from '../../components/section/section';
import { ErrorSummary } from '../../components/error-summary';
import { ApiProblemError } from '../../lib/api/client';
import { confirmPurchase, type PurchaseConfirmation, type PurchaseConfirmationInput, type PurchasePaymentInput } from './purchases-api';
import styles from '../identity/management.module.css';
import workspaceStyles from './purchase-workspace.module.css';

type Line = Readonly<{ itemId: string; quantity: string; unitCost: string }>;
/** Reads a line as people type it ("2,5" and "1.500,50") and returns the canonical decimals of the API. */
const canonicalLine = (line: Line): Line => ({ ...line, quantity: line.quantity.trim().replace(',', '.'),
  unitCost: parseMoneyInput(line.unitCost) ?? line.unitCost });
const lineSchema = z.object({ itemId: z.string().min(1, 'Seleccioná un producto.'), quantity: z.string(), unitCost: z.string() })
  .superRefine((line, context) => {
    const { quantity, unitCost } = canonicalLine(line);
    if (!/^(?:0|[1-9]\d{0,16})(?:\.\d{1,3})?$/.test(quantity)) context.addIssue({ code: 'custom', path: ['quantity'],
      message: 'Ingresá una cantidad, por ejemplo 12 o 2,5.' });
    if (!/^(?:0|[1-9]\d{0,17})\.\d{2}$/.test(unitCost)) context.addIssue({ code: 'custom', path: ['unitCost'],
      message: 'Ingresá el costo de una unidad, por ejemplo 1500 o 1.500,50.' });
  });
const formSchema = z.object({ supplierId: z.string().min(1), status: z.enum(['PENDING_PAYMENT', 'PAID']),
  method: z.string(), sessionId: z.string(), lines: z.array(lineSchema).min(1) });
type FormValues = z.infer<typeof formSchema>;

export interface PurchaseCreationProps {
  organizationId: string;
  branchId: string;
  role: 'OWNER' | 'ADMIN' | 'EMPLOYEE';
  suppliers: readonly { id: string; name: string }[];
  items: readonly { id: string; name: string; baseUnit: 'UNIT' | 'FRACTIONAL' }[];
  paymentMethods: readonly string[];
  sessions: readonly { id: string; deviceId: string; registerName: string }[];
  onConfirm?: typeof confirmPurchase;
  onConfirmed?: (purchase: PurchaseConfirmation) => void;
}

function totalCents(lines: readonly { quantity: string; unitCost: string }[]): bigint | null {
  let total = 0n;
  for (const line of lines) {
    if (!/^(?:0|[1-9]\d*)(?:\.\d{1,3})?$/.test(line.quantity)
      || !/^(?:0|[1-9]\d*)\.\d{2}$/.test(line.unitCost)) return null;
    const [whole, fraction = ''] = line.quantity.split('.');
    const quantity = BigInt(whole ?? '0') * 1000n + BigInt(fraction.padEnd(3, '0'));
    const cents = BigInt(line.unitCost.replace('.', ''));
    total += (quantity * cents + 500n) / 1000n;
  }
  return total;
}

export function PurchaseCreation({ organizationId, branchId, role, suppliers, items,
  paymentMethods, sessions, onConfirm = confirmPurchase, onConfirmed }: PurchaseCreationProps) {
  const [error, setError] = useState<ApiProblemError | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const key = useRef<string | null>(null);
  const form = useForm<FormValues>({ resolver: zodResolver(formSchema),
    defaultValues: { supplierId: '', status: 'PENDING_PAYMENT', method: '', sessionId: '',
      lines: [{ itemId: '', quantity: '', unitCost: '' }] } });
  const { fields, append, remove } = useFieldArray({ control: form.control, name: 'lines' });
  useEffect(() => {
    const subscription = form.watch(() => { key.current = null; });
    return () => subscription.unsubscribe();
  }, [form]);
  const values = form.watch();
  const total = totalCents((values.lines ?? []).map(canonicalLine));
  const totalText = total === null ? '—' : `${(total / 100n).toString()}.${(total % 100n).toString().padStart(2, '0')}`;
  const paid = role !== 'EMPLOYEE' && values.status === 'PAID';
  const needsPayment = paid && total !== 0n;
  const method = values.method;
  const selectedSession = sessions.find((session) => session.id === values.sessionId);
  const canSubmit = suppliers.length > 0 && items.length > 0 && total !== null
    && (!needsPayment || !!method && (method !== 'CASH' || !!selectedSession));

  async function submit(raw: FormValues) {
    const data = { ...raw, lines: raw.lines.map(canonicalLine) };
    if (!canSubmit || total === null) return;
    const invalidUnit = data.lines.some((line) => items.find((item) => item.id === line.itemId)?.baseUnit === 'UNIT'
      && !/^[1-9]\d*$/.test(line.quantity));
    if (invalidUnit || data.lines.some((line) =>
      !/^(?:0|[1-9]\d*)(?:\.\d{1,3})?$/.test(line.quantity)
      || BigInt(line.quantity.replace('.', '')) === 0n)) {
      setError(new ApiProblemError({ status: 400, code: 'PURCHASE_QUANTITY_INVALID',
        message: 'Usá cantidades positivas y enteras para productos por unidad.' }));
      return;
    }
    const operationKey = key.current ?? crypto.randomUUID(); key.current = operationKey;
    const input: PurchaseConfirmationInput = { branchId, supplierId: data.supplierId,
      clientOperationId: operationKey, lines: data.lines };
    const payment: PurchasePaymentInput | null = needsPayment ? { method: data.method, amount: totalText,
      ...(data.method === 'CASH' && selectedSession
        ? { cashSessionId: selectedSession.id, deviceId: selectedSession.deviceId } : {}) } : null;
    setError(null); setSuccess(null);
    try {
      const result = await onConfirm(organizationId, input, paid ? 'PAID' : 'PENDING_PAYMENT', payment, operationKey);
      setSuccess(`${result.status === 'PAID' ? 'Compra pagada' : 'Recepción pendiente de pago'} · ${result.id}`);
      onConfirmed?.(result);
      key.current = null;
      form.reset();
    } catch (cause) {
      setError(cause instanceof ApiProblemError ? cause : new ApiProblemError({ status: 0,
        code: 'PURCHASE_CONFIRM_FAILED', message: 'No pudimos confirmar la compra. Revisá los datos e intentá nuevamente.' }));
    }
  }

  return <section className={`${ui.card} ${ui.padded}`} aria-labelledby="purchase-create-heading">
    <div><h2 id="purchase-create-heading">{role === 'EMPLOYEE' ? 'Nueva recepción' : 'Nueva compra'}</h2>
      <p className={ui.note}>{role === 'EMPLOYEE' ? 'Registrá la mercadería recibida. El pago quedará pendiente.'
        : 'Registrá productos, costos y el estado inicial del pago.'}</p></div>
    <form className={styles.page} noValidate onSubmit={form.handleSubmit((data) => void submit(data))}>
      <div className={styles.fields}><div><label htmlFor="purchase-supplier">Proveedor</label>
        <select id="purchase-supplier" {...form.register('supplierId')}><option value="">Seleccioná un proveedor</option>
          {suppliers.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}</select>
        {form.formState.errors.supplierId ? <p role="alert">Seleccioná un proveedor.</p> : null}</div>
        {role !== 'EMPLOYEE' ? <div><label htmlFor="purchase-status">Estado al confirmar</label>
          <select id="purchase-status" {...form.register('status')}><option value="PENDING_PAYMENT">Pendiente de pago</option>
            <option value="PAID">Pagada</option></select></div> : null}</div>
      <h3 className={workspaceStyles.formHeading}>Productos recibidos</h3>
      <ol className={workspaceStyles.lines} aria-label="Productos recibidos">
      {fields.map((field, index) => <li key={field.id} className={workspaceStyles.line}>
        <div className={`${styles.fields} ${workspaceStyles.lineFields}`}><div className={workspaceStyles.itemField}><label htmlFor={`purchase-item-${index}`}>Producto</label>
          <select id={`purchase-item-${index}`} {...form.register(`lines.${index}.itemId`)}>
            <option value="">Seleccioná un producto</option>
            {items.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
            {form.formState.errors.lines?.[index]?.itemId ? <p role="alert">Seleccioná un producto.</p> : null}</div>
          <div><label htmlFor={`purchase-quantity-${index}`}>Cantidad</label>
            <input id={`purchase-quantity-${index}`} inputMode="decimal" autoComplete="off" aria-describedby={`purchase-quantity-hint-${index}`}
              aria-invalid={!!form.formState.errors.lines?.[index]?.quantity} {...form.register(`lines.${index}.quantity`)} />
            <p id={`purchase-quantity-hint-${index}`} className={workspaceStyles.hint}>{form.formState.errors.lines?.[index]?.quantity?.message ?? 'Por ejemplo 12 o 2,5.'}</p></div>
          <div><label htmlFor={`purchase-cost-${index}`}>Costo unitario</label>
            <input id={`purchase-cost-${index}`} inputMode="decimal" autoComplete="off" aria-describedby={`purchase-cost-hint-${index}`}
              aria-invalid={!!form.formState.errors.lines?.[index]?.unitCost} {...form.register(`lines.${index}.unitCost`)} />
            <p id={`purchase-cost-hint-${index}`} className={workspaceStyles.hint}>{form.formState.errors.lines?.[index]?.unitCost?.message ?? moneyInputHint}</p></div></div>
        {fields.length > 1 ? <button type="button" className={workspaceStyles.removeLine} aria-label={`Quitar producto ${index + 1}`}
          onClick={() => remove(index)}>Quitar</button> : null}
      </li>)}</ol>
      <button type="button" className={workspaceStyles.addLine} onClick={() => append({ itemId: '', quantity: '', unitCost: '' })}>Agregar otro producto</button>
      <p className={workspaceStyles.formTotal} aria-live="polite">Total estimado <strong>{total === null ? '—' : formatMoney(totalText)}</strong></p>
      {needsPayment ? <fieldset className={workspaceStyles.paymentGroup}><legend>Pago total</legend><div className={styles.fields}>
        <div><label htmlFor="purchase-method">Medio de pago</label><select id="purchase-method" {...form.register('method')}>
          <option value="">Seleccioná un medio</option>{paymentMethods.map((entry) =>
            <option key={entry} value={entry}>{paymentMethodLabel(entry)}</option>)}</select></div>
        {method === 'CASH' ? <div><label htmlFor="purchase-session">Turno de caja</label>
          <select id="purchase-session" {...form.register('sessionId')}><option value="">Elegí un turno abierto</option>
            {sessions.map((session) => <option key={session.id} value={session.id}>{session.registerName}</option>)}</select>
          {!sessions.length ? <p role="alert">Abrí un turno de caja en esta sucursal para pagar en efectivo.</p> : null}</div> : null}</div></fieldset> : null}
      <ErrorSummary error={error} />
      {success ? <p role="status">{success}</p> : null}
      <button type="submit" disabled={!canSubmit || form.formState.isSubmitting}>
        {form.formState.isSubmitting ? 'Confirmando…' : role === 'EMPLOYEE' ? 'Confirmar recepción' : 'Confirmar compra'}</button>
    </form>
  </section>;
}
