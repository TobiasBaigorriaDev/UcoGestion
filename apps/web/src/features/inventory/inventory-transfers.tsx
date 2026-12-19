'use client';

import { Fragment, useRef, useState } from 'react';

import { ConfirmQuestion } from '../../components/confirm-action';
import { ErrorSummary } from '../../components/error-summary';
import { OrganizationShortTime } from '../../components/organization-time';
import { CreateButton, PageHeader, Pill, sectionStyles as ui } from '../../components/section/section';
import { ApiProblemError } from '../../lib/api/client';
import { formatStockQuantity } from '../../lib/format-stock-quantity';
import { compensateTransfer, confirmTransfer, type StockItem, type Transfer } from './inventory-api';
import { CatalogTabs } from '../catalog/catalog-tabs';
import styles from '../identity/management.module.css';
import workspaceStyles from '../purchases/purchase-workspace.module.css';
import transferStyles from './inventory-transfers.module.css';
import { EntityAction } from '../../components/entity-action';

type Role = 'OWNER' | 'ADMIN' | 'EMPLOYEE' | 'CASHIER';
type Line = { key: string; itemId: string; quantity: string };
const shownLines = 3;
const decimal = /^(?:0|[1-9]\d{0,16})(?:\.\d{1,3})?$/;

export function InventoryTransfers({ organizationId, role, branches, originBranchId, stocks,
  transfers, nextCursor, onOriginChange, onReload, onLoadMore, onLoadMoreStocks,
  timezone, defaultCreating = false, onCreatingChange,
  onConfirm = confirmTransfer, onCompensate = compensateTransfer }: {
  organizationId: string; role: Role; branches: { id: string; name: string }[]; originBranchId: string;
  stocks: StockItem[]; transfers: Transfer[]; nextCursor: string | null;
  onOriginChange: (id: string) => void; onReload: () => void; onLoadMore?: () => void; onLoadMoreStocks?: () => void;
  /** Choosing another origin reloads the screen: whoever mounts it remembers that the form was open. */
  timezone?: string; defaultCreating?: boolean; onCreatingChange?: (creating: boolean) => void;
  onConfirm?: typeof confirmTransfer; onCompensate?: typeof compensateTransfer;
}) {
  const [creating, setCreating] = useState(defaultCreating);
  const revertButtons = useRef(new Map<string, HTMLButtonElement>());
  const [destination, setDestination] = useState('');
  const [lines, setLines] = useState<Line[]>([{ key: crypto.randomUUID(), itemId: stocks[0]?.itemId ?? '', quantity: '' }]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiProblemError | null>(null);
  const [message, setMessage] = useState('');
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const fieldIds: Record<string, string> = { destinationBranchId: 'transfer-destination' };
  const fieldLabels: Record<string, string> = { destinationBranchId: 'Destino' };
  for (const [index, line] of lines.entries()) {
    fieldIds[`item-${line.key}`] = `transfer-item-${line.key}`;
    fieldIds[`quantity-${line.key}`] = `transfer-quantity-${line.key}`;
    fieldLabels[`item-${line.key}`] = `Producto ${index + 1}`;
    fieldLabels[`quantity-${line.key}`] = `Cantidad ${index + 1}`;
  }
  function toggleForm(open: boolean) { setCreating(open); onCreatingChange?.(open); if (open) setMessage(''); else setError(null); }
  function changeLine(key: string, patch: Partial<Line>) {
    setLines((current) => current.map((line) => line.key === key ? { ...line, ...patch } : line));
  }
  async function submit(event: React.FormEvent) {
    event.preventDefault(); setError(null); setMessage('');
    if (!destination || destination === originBranchId || !branches.some((branch) => branch.id === destination)) {
      setError(new ApiProblemError({ status: 400, code: 'INVALID_DESTINATION',
        message: 'Elegí una sucursal de destino distinta del origen.',
        fieldErrors: { destinationBranchId: 'Elegí una sucursal de destino distinta del origen.' } })); return;
    }
    const seen = new Set<string>();
    const lineErrors: Record<string, string> = {};
    for (const line of lines) {
      const stock = stocks.find((entry) => entry.itemId === line.itemId);
      if (!stock) lineErrors[`item-${line.key}`] = 'Seleccioná un producto.';
      else if (seen.has(line.itemId)) lineErrors[`item-${line.key}`] = 'Este producto ya está en otra línea.';
      if (!stock || !decimal.test(line.quantity) || /^0(?:\.0+)?$/.test(line.quantity)
        || (stock.baseUnit === 'UNIT' && line.quantity.includes('.'))) {
        lineErrors[`quantity-${line.key}`] = stock?.baseUnit === 'UNIT'
          ? 'Ingresá una cantidad entera mayor que cero.' : 'Ingresá una cantidad mayor que cero con hasta tres decimales.';
      }
      seen.add(line.itemId);
    }
    if (!lines.length || Object.keys(lineErrors).length) {
      setError(new ApiProblemError({ status: 400, code: 'INVALID_LINES',
        message: 'Revisá las líneas: cada producto debe ser único y tener una cantidad válida; las unidades deben ser enteras.',
        fieldErrors: lineErrors })); return;
    }
    setBusy(true);
    try {
      await onConfirm(organizationId, { originBranchId, destinationBranchId: destination,
        lines: lines.map(({ itemId, quantity }) => ({ itemId, quantity })) });
      toggleForm(false); setDestination('');
      setMessage('Transferencia confirmada. Se actualiza el stock de las dos sucursales.');
      setLines([{ key: crypto.randomUUID(), itemId: stocks[0]?.itemId ?? '', quantity: '' }]); onReload();
    } catch (cause) { setError(problem(cause)); }
    finally { setBusy(false); }
  }
  async function compensate(id: string) {
    setBusy(true); setError(null); setMessage('');
    try { await onCompensate(organizationId, id); setConfirmId(null);
      setMessage('Transferencia revertida. Los productos volvieron a la sucursal de origen.'); onReload(); }
    catch (cause) { setError(problem(cause)); }
    finally { setBusy(false); }
  }
  const branchName = (id: string) => branches.find((branch) => branch.id === id)?.name ?? 'Sucursal no disponible';
  const canTransfer = role !== 'CASHIER';
  return <section className={ui.page} aria-labelledby="transfer-heading">
    <PageHeader id="transfer-heading" title="Transferencias de stock" subtitle="Mové productos de una sucursal a otra.">
      {canTransfer ? <CreateButton label="Nueva transferencia" open={creating} controls="transfer-create" onClick={() => toggleForm(!creating)} /> : null}
    </PageHeader>
    <CatalogTabs />
    <ErrorSummary error={error} fieldIds={fieldIds} fieldLabels={fieldLabels} />
    {message ? <p role="status" className={ui.status}>{message}</p> : null}
    {!canTransfer ? <p role="alert">Tu rol no puede confirmar transferencias.</p> : creating ?
      <form id="transfer-create" className={`${styles.page} ${ui.card} ${ui.padded} ${ui.formCard}`} onSubmit={(event) => void submit(event)} noValidate aria-labelledby="transfer-create-heading">
        <h2 id="transfer-create-heading">Nueva transferencia</h2>
        {branches.length < 2 ? <p className={ui.note}>Para transferir necesitás al menos dos sucursales activas.</p> : null}
        <div className={`${styles.fields} ${transferStyles.fields}`}>
          <div><label htmlFor="transfer-origin">Origen</label><select id="transfer-origin" value={originBranchId}
            onChange={(event) => onOriginChange(event.target.value)}>{branches.map((branch) =>
              <option key={branch.id} value={branch.id}>{branch.name}</option>)}</select></div>
          <div><label htmlFor="transfer-destination">Destino</label><select id="transfer-destination" value={destination}
            aria-invalid={!!error?.fieldErrors.destinationBranchId}
            aria-describedby={error?.fieldErrors.destinationBranchId ? 'transfer-destination-error' : undefined}
            onChange={(event) => setDestination(event.target.value)}><option value="">Elegí una sucursal</option>
            {branches.filter((branch) => branch.id !== originBranchId).map((branch) =>
              <option key={branch.id} value={branch.id}>{branch.name}</option>)}</select>
            {error?.fieldErrors.destinationBranchId ? <p id="transfer-destination-error">{error.fieldErrors.destinationBranchId}</p> : null}</div>
        </div>
        <h3 className={workspaceStyles.formHeading}>Productos a enviar</h3><ol className={workspaceStyles.lines}>{lines.map((line, index) => {
          const stock = stocks.find((entry) => entry.itemId === line.itemId);
          return <li className={workspaceStyles.line} key={line.key}><div className={`${styles.fields} ${transferStyles.fields}`}>
            <div><label htmlFor={`transfer-item-${line.key}`}><EntityAction label="Producto" name={String(index + 1)} /></label>
              <select id={`transfer-item-${line.key}`} value={line.itemId}
                aria-invalid={!!error?.fieldErrors[`item-${line.key}`]}
                aria-describedby={error?.fieldErrors[`item-${line.key}`] ? `transfer-item-error-${line.key}` : undefined}
                onChange={(event) => changeLine(line.key, { itemId: event.target.value })}>
                {stocks.map((entry) => <option key={entry.itemId} value={entry.itemId}>{entry.itemName}</option>)}</select>
              {error?.fieldErrors[`item-${line.key}`] ? <p id={`transfer-item-error-${line.key}`}>{error.fieldErrors[`item-${line.key}`]}</p> : null}</div>
            <div><label htmlFor={`transfer-quantity-${line.key}`}><EntityAction label="Cantidad" name={stock ? `de ${stock.itemName}` : String(index + 1)} /></label>
              <input id={`transfer-quantity-${line.key}`} type="text" inputMode="decimal" value={line.quantity}
                aria-invalid={!!error?.fieldErrors[`quantity-${line.key}`]}
                aria-describedby={error?.fieldErrors[`quantity-${line.key}`] ? `transfer-quantity-error-${line.key}` : undefined}
                onChange={(event) => changeLine(line.key, { quantity: event.target.value })} />
              {error?.fieldErrors[`quantity-${line.key}`] ? <p id={`transfer-quantity-error-${line.key}`}>{error.fieldErrors[`quantity-${line.key}`]}</p> : null}
              <span className={workspaceStyles.hint}>Disponible: {stock ? formatStockQuantity(stock.quantity) : '—'}</span></div></div>
            {lines.length > 1 ? <button type="button" className={workspaceStyles.removeLine} aria-label={`Quitar producto ${index + 1}`} onClick={() => setLines((current) => current.filter((entry) => entry.key !== line.key))}>Quitar</button> : null}
          </li>;
        })}</ol>
        <button type="button" className={workspaceStyles.addLine} disabled={!stocks.length || lines.length >= 100}
            onClick={() => setLines((current) => [...current, { key: crypto.randomUUID(), itemId: stocks[0]?.itemId ?? '', quantity: '' }])}>Agregar otro producto</button>
        <div className={transferStyles.submit}><button type="submit" disabled={busy || !stocks.length || branches.length < 2}>
          {busy ? 'Confirmando…' : 'Confirmar transferencia'}</button>
          {onLoadMoreStocks ? <button type="button" className={styles.secondary} onClick={onLoadMoreStocks}>Cargar más productos</button> : null}</div>
      </form> : null}
    <section className={ui.tableCard} aria-label="Transferencias confirmadas">
      {transfers.length === 0 ? <div className={ui.empty}><p>No hay transferencias en esta sucursal.</p></div> : <>
        <table className={ui.table}><caption>Transferencias de stock</caption>
          <thead><tr><th scope="col">Recorrido</th><th scope="col">Productos</th><th scope="col">Fecha</th><th scope="col">Estado</th>
            {canTransfer ? <th scope="col"><span className={ui.hidden}>Acciones</span></th> : null}</tr></thead>
          <tbody>{transfers.map((transfer) => {
            const route = `${branchName(transfer.originBranchId)} → ${branchName(transfer.destinationBranchId)}`;
            const hiddenLines = transfer.lines.slice(shownLines);
            return <Fragment key={transfer.id}>
              <tr data-selected={confirmId === transfer.id}>
                <th scope="row" className={ui.strong}>{route}</th>
                <td className={ui.wide}><TransferLines lines={transfer.lines.slice(0, shownLines)} />
                  {hiddenLines.length ? <details className={transferStyles.more}>
                    <summary>{hiddenLines.length === 1 ? 'Ver 1 producto más' : `Ver ${hiddenLines.length} productos más`}</summary>
                    <TransferLines lines={hiddenLines} /></details> : null}</td>
                <td data-label="Fecha" className={ui.noWrap}><OrganizationShortTime value={transfer.occurredAt} timezone={timezone} /></td>
                <td data-label="Estado">{transfer.compensatedBy ? <Pill>Revertida</Pill> : transfer.compensates ? <Pill tone="blue">Reversión</Pill>
                  : <Pill tone="success">Confirmada</Pill>}</td>
                {canTransfer ? <td className={ui.actions}><div>{!transfer.compensatedBy && !transfer.compensates
                  ? <button type="button" className={ui.secondary} disabled={busy} aria-expanded={confirmId === transfer.id}
                    ref={(node) => { if (node) revertButtons.current.set(transfer.id, node); else revertButtons.current.delete(transfer.id); }}
                    onClick={() => setConfirmId(confirmId === transfer.id ? null : transfer.id)}><EntityAction label="Revertir" name={`transferencia ${route}`} /></button> : null}</div></td> : null}
              </tr>
              {confirmId === transfer.id ? <tr className={ui.expanded}><td colSpan={5}>
                <ConfirmQuestion title="¿Revertir esta transferencia?" confirmLabel={busy ? 'Revirtiendo…' : 'Sí, revertir la transferencia'} busy={busy}
                  onBack={() => { setConfirmId(null); revertButtons.current.get(transfer.id)?.focus(); }} onConfirm={() => void compensate(transfer.id)}>
                  Los productos vuelven a la sucursal de origen, si hay stock suficiente en el destino. La transferencia original queda en el historial.</ConfirmQuestion>
              </td></tr> : null}
            </Fragment>;
          })}</tbody></table>
        <div className={ui.footer}><p role="status">{transfers.length} {transfers.length === 1 ? 'transferencia' : 'transferencias'}</p>
          {nextCursor && onLoadMore ? <button type="button" className={ui.secondary} onClick={onLoadMore}>Cargar más transferencias</button> : null}</div>
      </>}
    </section>
  </section>;
}

function TransferLines({ lines }: { lines: Transfer['lines'] }) {
  return <ul className={transferStyles.lines}>{lines.map((line) => <li key={line.itemId}>{line.itemName} <strong>× {formatStockQuantity(line.quantity)}</strong></li>)}</ul>;
}

function problem(cause: unknown): ApiProblemError {
  return cause instanceof ApiProblemError ? cause : new ApiProblemError({ status: 0, code: 'TRANSFER_FAILED',
    message: 'No pudimos confirmar la transferencia. Intentá nuevamente.' });
}
