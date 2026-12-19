'use client';

import { formatStockQuantity } from '../../lib/format-stock-quantity';

import { Fragment, useRef, useState } from 'react';

import { ConfirmQuestion } from '../../components/confirm-action';
import { OrganizationShortTime } from '../../components/organization-time';
import { Choices, PageHeader, Pill, SearchField, sectionStyles as ui } from '../../components/section/section';

import { ErrorSummary } from '../../components/error-summary';
import { ApiProblemError } from '../../lib/api/client';
import { compensateAdjustment, confirmAdjustment, type Adjustment, type StockItem } from './inventory-api';
import { CatalogTabs } from '../catalog/catalog-tabs';
import styles from '../identity/management.module.css';
import adjustmentStyles from './inventory-adjustments.module.css';
import { EntityAction } from '../../components/entity-action';

const reasons = [
  ['CONTEO_FISICO', 'Conteo físico'], ['ROTURA', 'Rotura'], ['PERDIDA', 'Pérdida'],
  ['VENCIMIENTO', 'Vencimiento'], ['CORRECCION', 'Corrección'], ['OTRO', 'Otro'],
] as const;
const reasonLabels: Record<string, string> = Object.fromEntries([
  ['INVENTARIO_INICIAL', 'Inventario inicial'], ...reasons,
]);
const decimal = /^(?:0|[1-9]\d{0,16})(?:\.\d{1,3})?$/;
type Role = 'OWNER' | 'ADMIN' | 'EMPLOYEE' | 'CASHIER';

export function InventoryAdjustments({ timezone, compact = false, historyOnly = false, organizationId, branchId, role, stocks, adjustments, nextCursor,
  onReload, onLoadMore, onLoadMoreStocks, onConfirm = confirmAdjustment, onCompensate = compensateAdjustment }: {
  timezone?: string; compact?: boolean; historyOnly?: boolean; organizationId: string; branchId: string; role: Role; stocks: StockItem[]; adjustments: Adjustment[];
  nextCursor: string | null; onReload: () => void; onLoadMore?: () => void; onLoadMoreStocks?: () => void;
  onConfirm?: typeof confirmAdjustment; onCompensate?: typeof compensateAdjustment;
}) {
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState<'ALL' | 'INCREASE' | 'DECREASE'>('ALL');
  const visibleAdjustments = adjustments.filter((adjustment) => (kind === 'ALL' || adjustment.direction === kind)
    && adjustment.itemName.toLocaleLowerCase('es').includes(search.trim().toLocaleLowerCase('es')));
  const revertButtons = useRef(new Map<string, HTMLButtonElement>());
  const [itemId, setItemId] = useState(stocks[0]?.itemId ?? '');
  const [direction, setDirection] = useState<'INCREASE' | 'DECREASE'>('INCREASE');
  const [quantity, setQuantity] = useState('');
  const [reason, setReason] = useState<string>('CONTEO_FISICO');
  const [observation, setObservation] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiProblemError | null>(null);
  const [message, setMessage] = useState('');
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const fieldPrefix = compact ? `adjustment-${stocks[0]?.itemId ?? 'product'}` : 'adjustment';
  const selected = stocks.find((stock) => stock.itemId === itemId);
  const quantityError = error?.fieldErrors.quantity;
  const itemError = error?.fieldErrors.itemId;
  async function submit(event: React.FormEvent) {
    event.preventDefault(); setError(null); setMessage('');
    if (!selected || !decimal.test(quantity) || /^0(?:\.0+)?$/.test(quantity)
      || (selected.baseUnit === 'UNIT' && quantity.includes('.'))) {
      const field = selected ? 'quantity' : 'itemId';
      const fieldMessage = !selected ? 'Seleccioná un producto.' : selected.baseUnit === 'UNIT'
        ? 'La cantidad debe ser entera y mayor que cero.'
        : 'Ingresá una cantidad mayor que cero con hasta tres decimales.';
      setError(new ApiProblemError({ status: 400, code: 'INVALID_QUANTITY',
        message: fieldMessage, fieldErrors: { [field]: fieldMessage } })); return;
    }
    setBusy(true);
    try {
      await onConfirm(organizationId, { branchId, itemId, direction, quantity, reason,
        observation: observation.trim() || null });
      setMessage('Ajuste confirmado. El historial y el stock se actualizarán.');
      setQuantity(''); setObservation(''); onReload();
    } catch (cause) {
      const issue = problem(cause);
      setError(issue.code === 'INSUFFICIENT_STOCK' ? new ApiProblemError({ status: issue.status,
        code: issue.code, message: issue.message, traceId: issue.traceId,
        fieldErrors: { quantity: issue.message } }) : issue);
    }
    finally { setBusy(false); }
  }
  async function compensate(id: string) {
    setBusy(true); setError(null); setMessage('');
    try { await onCompensate(organizationId, id, null); setMessage('Ajuste revertido. El movimiento contrario quedó en el historial.'); setConfirmId(null); onReload(); }
    catch (cause) { setError(problem(cause)); }
    finally { setBusy(false); }
  }
  return <section className={compact ? styles.page : ui.page} aria-label={compact ? "Cambiar stock" : undefined} aria-labelledby={compact ? undefined : "adjustment-heading"}>
    {!compact ? <>
      <PageHeader id="adjustment-heading" title={historyOnly ? 'Historial de ajustes' : 'Ajustes de inventario'}
        subtitle="Cada cambio de stock con su motivo. Si hubo un error, revertí el ajuste." />
      <CatalogTabs />
    </> : null}
    <ErrorSummary error={error} fieldIds={{ itemId: `${fieldPrefix}-item`, quantity: `${fieldPrefix}-quantity` }}
      fieldLabels={{ itemId: 'Producto', quantity: 'Cantidad' }} />{message ? <p role="status" className={compact ? undefined : ui.status}>{message}</p> : null}
    {historyOnly ? null : role === 'CASHIER' ? <p role="alert">Tu rol puede consultar stock, pero no confirmar ajustes.</p> :
      <form className={compact ? styles.page : `${styles.page} ${ui.card} ${ui.padded} ${ui.formCard}`} onSubmit={(event) => void submit(event)} noValidate>
        <h2>Nuevo ajuste</h2><div className={compact ? adjustmentStyles.verticalFields : styles.fields}>
          {!compact ? <div><label htmlFor={`${fieldPrefix}-item`}>Producto</label><select id={`${fieldPrefix}-item`} value={itemId}
            aria-invalid={!!itemError} aria-describedby={itemError ? `${fieldPrefix}-item-error` : undefined}
            onChange={(event) => setItemId(event.target.value)} required>
            {stocks.map((stock) => <option key={stock.itemId} value={stock.itemId}>{stock.itemName}</option>)}</select>
            {itemError ? <p id={`${fieldPrefix}-item-error`}>{itemError}</p> : null}</div> : null}
          <div><label htmlFor={`${fieldPrefix}-direction`}>Tipo de ajuste</label><select id={`${fieldPrefix}-direction`}
            value={direction} onChange={(event) => setDirection(event.target.value as 'INCREASE' | 'DECREASE')}>
            <option value="INCREASE">Ingreso</option><option value="DECREASE">Egreso</option></select></div>
          <div><label htmlFor={`${fieldPrefix}-quantity`}>Cantidad</label><input id={`${fieldPrefix}-quantity`}
            type="text" inputMode="decimal" value={quantity} onChange={(event) => setQuantity(event.target.value)}
            aria-invalid={!!quantityError} aria-describedby={quantityError ? `${fieldPrefix}-quantity-error` : undefined} />
            {quantityError ? <p id={`${fieldPrefix}-quantity-error`}>{quantityError}</p> : null}
            <span>{selected?.baseUnit === 'UNIT' ? 'Unidades enteras.' : 'Hasta tres decimales.'}</span></div>
          <div><label htmlFor={`${fieldPrefix}-reason`}>Motivo</label><select id={`${fieldPrefix}-reason`} value={reason}
            onChange={(event) => setReason(event.target.value)}>
            {(role === 'OWNER' || role === 'ADMIN' ? [['INVENTARIO_INICIAL', 'Inventario inicial'] as const, ...reasons] : reasons)
              .map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div>
          <div><label htmlFor={`${fieldPrefix}-observation`}>Observación (opcional)</label><input id={`${fieldPrefix}-observation`}
            value={observation} maxLength={2000} onChange={(event) => setObservation(event.target.value)} /></div>
        </div><button type="submit" disabled={busy || !stocks.length}>{busy ? 'Confirmando…' : 'Confirmar ajuste'}</button>
        {onLoadMoreStocks ? <button type="button" onClick={onLoadMoreStocks}>Cargar más productos</button> : null}
      </form>}
    {!compact ? <section className={ui.tableCard} aria-label="Ajustes confirmados">
      {adjustments.length === 0 ? <div className={ui.empty}><p>No hay ajustes confirmados en esta sucursal.</p></div> : <>
        <div className={ui.toolbar}>
          <SearchField id={`${fieldPrefix}-search`} label="Buscar producto" placeholder="Buscar producto…" value={search} onChange={setSearch} />
          <span className={ui.spacer} />
          <Choices label="Tipo de ajuste mostrado" value={kind} onChange={setKind}
            options={[{ value: 'ALL', label: 'Todos' }, { value: 'INCREASE', label: 'Ingresos' }, { value: 'DECREASE', label: 'Egresos' }]} />
        </div>
        {visibleAdjustments.length === 0 ? <div className={ui.empty}><p role="status">Ningún ajuste coincide con la búsqueda.</p>
          <button type="button" className={ui.secondary} onClick={() => { setSearch(''); setKind('ALL'); }}>Limpiar filtros</button></div>
          : <table className={ui.table}><caption>Ajustes de stock</caption>
            <thead><tr><th scope="col">Producto</th><th scope="col">Fecha</th><th scope="col">Motivo</th>
              <th scope="col" className={ui.number}>Cantidad</th>{role !== 'CASHIER' ? <th scope="col"><span className={ui.hidden}>Acciones</span></th> : null}</tr></thead>
            <tbody>{visibleAdjustments.map((adjustment) => <Fragment key={adjustment.id}>
              <tr data-selected={confirmId === adjustment.id}>
                <th scope="row" className={ui.strong}>{adjustment.itemName}</th>
                <td data-label="Fecha" className={ui.noWrap}><OrganizationShortTime value={adjustment.occurredAt} timezone={timezone} /></td>
                <td data-label="Motivo"><span>{reasonLabels[adjustment.reason] ?? adjustment.reason}
                  {adjustment.observation ? <span className={ui.sub}>{adjustment.observation}</span> : null}</span></td>
                <td data-label="Cantidad" className={`${ui.number} ${ui.strong} ${adjustment.direction === 'INCREASE' ? ui.positive : ui.negative}`}><span>
                  <span className={ui.hidden}>{adjustment.direction === 'INCREASE' ? 'Ingreso de ' : 'Egreso de '}</span>
                  <span aria-hidden="true">{adjustment.direction === 'INCREASE' ? '+' : '−'}</span>{formatStockQuantity(adjustment.quantity)}</span></td>
                {role !== 'CASHIER' ? <td className={ui.actions}><div>
                  {adjustment.compensatedBy ? <Pill>Revertido</Pill> : adjustment.compensates ? <Pill tone="blue">Reversión</Pill>
                    : <button type="button" className={ui.secondary} disabled={busy} aria-expanded={confirmId === adjustment.id}
                      ref={(node) => { if (node) revertButtons.current.set(adjustment.id, node); else revertButtons.current.delete(adjustment.id); }}
                      onClick={() => setConfirmId(confirmId === adjustment.id ? null : adjustment.id)}><EntityAction label="Revertir" name={`ajuste de ${adjustment.itemName}`} /></button>}
                </div></td> : null}
              </tr>
              {confirmId === adjustment.id ? <tr className={ui.expanded}><td colSpan={5}>
                <ConfirmQuestion title={`¿Revertir el ajuste de ${adjustment.itemName}?`} confirmLabel={busy ? 'Revirtiendo…' : 'Sí, revertir el ajuste'} busy={busy}
                  onBack={() => { setConfirmId(null); revertButtons.current.get(adjustment.id)?.focus(); }} onConfirm={() => void compensate(adjustment.id)}>
                  Se registra un movimiento contrario que deja el stock como estaba. El ajuste original queda en el historial.</ConfirmQuestion>
              </td></tr> : null}
            </Fragment>)}</tbody></table>}
        <div className={ui.footer}><p role="status">{visibleAdjustments.length} {visibleAdjustments.length === 1 ? 'ajuste' : 'ajustes'}</p>
          {nextCursor && onLoadMore ? <button type="button" className={ui.secondary} onClick={onLoadMore}>Cargar más ajustes</button> : null}</div>
      </>}
    </section> : null}
  </section>;
}

function problem(cause: unknown): ApiProblemError {
  return cause instanceof ApiProblemError ? cause : new ApiProblemError({ status: 0,
    code: 'ADJUSTMENT_FAILED', message: 'No pudimos confirmar la operación. Intentá nuevamente.' });
}
