'use client';
import { OrganizationTime } from '../../components/organization-time';

import { useEffect,useRef,useState, type ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Money, validateNonNegativeMoney, validatePositiveMoney } from '@uconext/shared';
import { z } from 'zod';
import { ErrorSummary } from '../../components/error-summary';
import { ApiProblemError } from '../../lib/api/client';
import { CashCommandRetry, cashCommand,cashRejectionIsDefinitive, type CashSession, type CashView, type CashWorkspaceData } from './cash-api';
import { ensureMainRegister } from './cash-register-management';
import styles from '../identity/management.module.css';
import cashStyles from './cash.module.css';
import { NavIcon } from '../../components/nav-icons';
import { CreateButton, PageHeader, Pill, sectionStyles as ui } from '../../components/section/section';
import { formatMoney } from '../../lib/format';
import { moneyInputHint, parseMoneyInput } from '../../lib/money-input';

export type { CashWorkspaceData } from './cash-api';
const openingSchema=z.object({cashRegisterId:z.union([z.uuid(),z.literal('')],'Seleccioná una caja disponible.'),
  openingCash:z.string().refine(v=>{const amount=parseMoneyInput(v);return amount!==null && validateNonNegativeMoney(amount)!==undefined;},'Ingresá un importe válido, por ejemplo 0, 1500 o 1.500,50.')});
const movementSchema=z.object({path:z.enum(['manual-deposits','manual-withdrawals']),
  amount:z.string().refine(v=>{const amount=parseMoneyInput(v);return amount!==null && validatePositiveMoney(amount)!==undefined;},'Ingresá un importe mayor que cero, por ejemplo 2500 o 2.500,50.'),
  reason:z.string().trim().min(1,'El motivo es obligatorio.').max(2000,'El motivo no puede superar los 2000 caracteres.')});
export function cashError(cause:unknown):ApiProblemError {
  if (cause instanceof ApiProblemError) return cause;
  const code=cause instanceof Error ? cause.message : 'REQUEST_FAILED';
  const message=code==='OFFLINE_PENDING' ? 'Todavía hay operaciones pendientes. Sincronizá y reintentá; la sesión sigue congelada.'
    : 'No pudimos completar la operación. Revisá la conexión, actualizá el estado y reintentá.';
  return new ApiProblemError({status:0,code,message});
}

export function CashOperations({organizationId,branchId,role,data,localDeviceId,onReload,
  onCommand=(path,body,key)=>cashCommand(organizationId,path,body,key),sessionActions,viewSelector,view='ACTIVE',
  createRegister=()=>ensureMainRegister(organizationId,branchId)}: {
  organizationId:string;branchId:string;role:'OWNER'|'ADMIN'|'CASHIER'|'EMPLOYEE';data:CashWorkspaceData;
  localDeviceId?:string|undefined;onReload:()=>void;onCommand?:(path:string,body:unknown,key:string)=>Promise<unknown>;
  sessionActions?:(session:CashSession)=>ReactNode;
  /** Creates the single register when the shop has none (D09). */
  createRegister?:()=>Promise<string>;
  /** Tabs with which shifts to list, rendered under the page title. */
  viewSelector?:ReactNode;
  view?:CashView;
}) {
  const [error,setError]=useState<ApiProblemError|null>(null),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
  const [selected,setSelected]=useState(data.sessions[0]?.id ?? '');
  const session=data.sessions.find(row=>row.id===selected) ?? data.sessions[0];
  const [panel,setPanel]=useState<'none'|'movement'|'close'>('none'),[openingAnother,setOpeningAnother]=useState(false);
  const detail=useRef<HTMLElement>(null);
  const device=data.devices.find(row=>row.id===localDeviceId && row.status==='ACTIVE');
  const available=data.registers.filter(row=>row.available);
  const canEnableDevice=role==='OWNER' || role==='ADMIN';
  const firstRegister=data.registers.length===0 && data.sessions.length===0;
  const createdRegister=useRef<string|null>(null);
  const opening=useForm<z.infer<typeof openingSchema>>({resolver:zodResolver(openingSchema),
    defaultValues:{cashRegisterId:available[0]?.id ?? '',openingCash:''}});
  const movement=useForm<z.infer<typeof movementSchema>>({resolver:zodResolver(movementSchema),
    defaultValues:{path:'manual-deposits',amount:'',reason:''}});
  const resetMovement=movement.reset;
  // A shift already closing, closed or in conflict has one thing to do; its steps stay open even after it goes back to OPEN.
  const mustAct=!!session && (session.status!=='OPEN' || session.deviceStatus==='UNRECOVERABLE');
  useEffect(()=>{resetMovement();setPanel(mustAct?'close':'none');},[session?.id,resetMovement]); // Each shift starts folded.
  useEffect(()=>{if(mustAct)setPanel('close');},[mustAct]);
  const retry=new CashCommandRetry(`${organizationId}:${data.actorUserId}:${localDeviceId ?? 'unbound'}`);
  async function execute(path:string,body:unknown,success:string,reset:()=>void) {
    setBusy(true);setError(null);setMessage('');
    try {
      const key=await retry.key(path,body);
      await onCommand(path,body,key);retry.complete(path);reset();setMessage(success);setOpeningAnother(false);onReload();
    } catch (cause) {
      // An HTTP rejection is definitive; transport/processing failures retain the exact retry.
      if (cashRejectionIsDefinitive(cause)) retry.complete(path);
      setError(cashError(cause));
    } finally {setBusy(false);}
  }
  async function open(values:z.infer<typeof openingSchema>) {
    if (!device) return;
    let cashRegisterId=values.cashRegisterId || available[0]?.id || createdRegister.current;
    if (!cashRegisterId) {
      setBusy(true);setError(null);setMessage('');
      try {cashRegisterId=createdRegister.current=await createRegister();}
      catch (cause) {setError(cashError(cause));setBusy(false);return;}
    }
    await execute('open',{branchId,cashRegisterId,deviceId:device.id,
      openingCash:Money.from(parseMoneyInput(values.openingCash) ?? values.openingCash).toString()},
    'Turno abierto. Ya podés vender.',()=>opening.reset());
  }
  if (role==='EMPLOYEE') return <p role="status">Tu rol no opera la caja.</p>;
  const active=view==='ACTIVE',ownDevice=!!session && device?.id===session.deviceId;
  const canOpen=active && !!device && (available.length>0 || firstRegister && canEnableDevice);
  const showOpening=canOpen && (!session || openingAnother);
  const toggle=(next:'movement'|'close')=>setPanel(panel===next?'none':next);
  function choose(id:string) {
    setSelected(id);movement.reset();setError(null);setMessage('');
    detail.current?.focus();
  }
  return <section className={ui.page} aria-labelledby="cash-sessions-heading">
    <PageHeader id="cash-sessions-heading" title="Turno de caja" subtitle="Abrí el turno, registrá el efectivo que entra o sale y cerrá la caja al final del día.">
      {canOpen && session ? <CreateButton label="Abrir otro turno" open={openingAnother} controls="cash-opening" onClick={()=>setOpeningAnother(!openingAnother)}/>:null}
    </PageHeader>
    {viewSelector}
    <ErrorSummary error={error}/>{message ? <p role="status" className={ui.status}>{message}</p>:null}
    {active && !device ? <section className={`${ui.card} ${ui.padded} ${cashStyles.notice}`} aria-label="Este equipo no está habilitado para la caja">
      <h2>Este equipo no está habilitado para la caja</h2>
      {canEnableDevice ? <><p>Para abrir turnos y cobrar desde este equipo, habilitalo una sola vez: creás un PIN y queda autorizado para esta sucursal.</p>
        <div><a className={cashStyles.primaryLink} href="/workspace/offline">Habilitar este equipo</a></div></>
        : <p>Pedile al dueño o a un administrador que habilite este equipo para la caja. Después vas a poder abrir tu turno desde acá.</p>}
    </section>:null}
    {active && device && firstRegister && !canEnableDevice ? <p className={cashStyles.empty}>Pedile al dueño o a un administrador que abra la caja por primera vez.</p>:null}
    {showOpening ? <form id="cash-opening" className={`${styles.page} ${ui.card} ${ui.padded} ${cashStyles.panel} ${cashStyles.opening}`} noValidate onSubmit={opening.handleSubmit(open)}>
      <h2>Abrir turno</h2><div className={styles.fields}>
        {available.length>1 ? <div><label htmlFor="cash-opening-register">Caja</label><select id="cash-opening-register" {...opening.register('cashRegisterId')}>
          {available.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}</select>
          {opening.formState.errors.cashRegisterId ? <p role="alert">{opening.formState.errors.cashRegisterId.message}</p>:null}</div>:null}
        <div><label htmlFor="cash-opening-amount">¿Con cuánto efectivo empezás?</label><input id="cash-opening-amount" inputMode="decimal"
          aria-invalid={!!opening.formState.errors.openingCash} aria-describedby="cash-opening-error" {...opening.register('openingCash')}/>
          <p id="cash-opening-error">{opening.formState.errors.openingCash?.message ?? 'Lo que hay en la caja ahora. Podés empezar con 0.'}</p></div>
      </div><p className={cashStyles.note}>Este equipo queda asociado al turno hasta que lo cierres.</p>
      <button type="submit" disabled={busy}>{busy?'Abriendo…':'Abrir turno'}</button>
    </form>:null}
    {!session && !showOpening ? <div className={`${ui.card} ${cashStyles.emptyCard}`}><p>{emptyText[view]}</p></div>:null}
    {session ? <section ref={detail} tabIndex={-1} className={`${ui.card} ${ui.padded}`} aria-label={active?'Turno actual':'Turno elegido'}>
      <div className={cashStyles.summaryHead}><h2>{session.registerName}</h2><ShiftPill session={session}/></div>
      <dl className={cashStyles.figures}>
        <div><dt>{active?'Efectivo esperado en la caja':'Efectivo esperado al cerrar'}</dt><dd className={cashStyles.expected}>{formatMoney(active?session.expectedCash:session.closure?.expectedCash ?? session.expectedCash,session.currencyCode)}</dd></div>
        <div><dt>Apertura</dt><dd><OrganizationTime value={session.openedAt} /> · Inicial {formatMoney(session.openingCash,session.currencyCode)}</dd></div>
      </dl>
      {session.status==='OPEN' && !mustAct ? <div className={cashStyles.shiftActions}>
        {ownDevice ? <button type="button" className={ui.secondary} aria-expanded={panel==='movement'} aria-controls="cash-panel"
          onClick={()=>toggle('movement')}><NavIcon name="banknote" className={ui.buttonIcon}/>Ingresar o retirar efectivo</button>:null}
        {sessionActions ? <button type="button" className={ui.secondary} aria-expanded={panel==='close'} aria-controls="cash-panel"
          onClick={()=>toggle('close')}><NavIcon name="wallet" className={ui.buttonIcon}/>Cerrar la caja</button>:null}
      </div>:null}
      {session.status==='OPEN' && !ownDevice ? <p className={cashStyles.note}>Este turno se opera desde el equipo donde se abrió (dispositivo asociado).</p>:null}
    </section>:null}
    {session && panel==='movement' && session.status==='OPEN' && ownDevice ? <form id="cash-panel" noValidate className={`${styles.page} ${ui.card} ${ui.padded} ${cashStyles.panel}`}
      onSubmit={movement.handleSubmit(values=>execute(values.path,
        {cashSessionId:session.id,deviceId:session.deviceId,amount:Money.from(parseMoneyInput(values.amount) ?? values.amount).toString(),reason:values.reason},
        'Movimiento registrado.',()=>{movement.reset();setPanel('none');}))}>
      <h2>Ingresar o retirar efectivo</h2>
      <div className={styles.fields}><div><label htmlFor="cash-movement-type">Tipo de movimiento</label>
        <select id="cash-movement-type" aria-describedby="cash-movement-type-hint" {...movement.register('path')}><option value="manual-deposits">Ingreso de efectivo</option>
          <option value="manual-withdrawals">Retiro de efectivo</option></select>
          <p id="cash-movement-type-hint">El ingreso suma a la caja; el retiro resta.</p></div>
        <div><label htmlFor="cash-movement-amount">Importe</label><input id="cash-movement-amount" inputMode="decimal"
          aria-invalid={!!movement.formState.errors.amount} aria-describedby="cash-movement-amount-error" {...movement.register('amount')}/>
          <p id="cash-movement-amount-error">{movement.formState.errors.amount?.message ?? moneyInputHint}</p></div>
        <div><label htmlFor="cash-movement-reason">Motivo</label><input id="cash-movement-reason"
          aria-invalid={!!movement.formState.errors.reason} aria-describedby="cash-movement-reason-error" {...movement.register('reason')}/>
          <p id="cash-movement-reason-error">{movement.formState.errors.reason?.message ?? 'Por ejemplo: cambio para el día, pago a un proveedor.'}</p></div></div>
      <button type="submit" disabled={busy}>Registrar movimiento</button>
    </form>:null}
    {session && sessionActions && (panel==='close' || mustAct) ? <div id="cash-panel" className={`${styles.page} ${ui.card} ${ui.padded} ${cashStyles.panel}`}>
      {sessionActions(session)}</div>:null}
    {data.sessions.length>1 ? <ShiftTable sessions={data.sessions} view={view} selectedId={session?.id} busy={busy} onSelect={choose}/>:null}
  </section>;
}

const emptyText:Readonly<Record<CashView,string>>={ACTIVE:'No hay turnos abiertos.',FINAL:'Todavía no hay turnos cerrados.',
  PENDING_REVIEW:'No hay diferencias para revisar.'};

function ShiftPill({session}:{session:CashSession}) {
  return <Pill tone={session.status==='OPEN'?'success':session.status==='CLOSING' || session.status==='CONFLICTED'?'warning':'neutral'}>
    {shiftStatusName(session.status)}</Pill>;
}

function ShiftTable({sessions,view,selectedId,busy,onSelect}:{sessions:readonly CashSession[];view:CashView;selectedId:string|undefined;
  busy:boolean;onSelect:(id:string)=>void}) {
  const closed=view!=='ACTIVE';
  return <section className={ui.tableCard} aria-labelledby="cash-shifts-heading">
    <div className={ui.cardHeader}><h2 id="cash-shifts-heading">{closed?view==='FINAL'?'Turnos cerrados':'Turnos con diferencias':'Turnos de la sucursal'}</h2>
      <p>Elegí uno para ver su detalle.</p></div>
    <table className={ui.table}><caption>Turnos de caja</caption>
      <thead><tr><th scope="col">Caja</th><th scope="col">Apertura</th><th scope="col">Estado</th><th scope="col" className={ui.number}>Esperado</th>
        {closed?<><th scope="col" className={ui.number}>Contado</th><th scope="col" className={ui.number}>Diferencia</th></>:null}</tr></thead>
      <tbody>{sessions.map(row=>{
        const counted=row.closure?.countedCash ?? row.exceptionalClosure?.countedCash ?? null;
        const difference=row.closure?.difference ?? row.exceptionalClosure?.differenceObserved ?? null;
        return <tr key={row.id} data-selected={row.id===selectedId}>
          <th scope="row"><button type="button" className={ui.link} disabled={busy} aria-current={row.id===selectedId?'true':undefined}
            onClick={()=>onSelect(row.id)}>{row.registerName}</button></th>
          <td data-label="Apertura"><OrganizationTime value={row.openedAt}/></td>
          <td data-label="Estado"><span className={cashStyles.pills}><ShiftPill session={row}/>
            {row.differenceReview?.status==='PENDING_REVIEW'?<Pill tone="warning">Por revisar</Pill>:null}</span></td>
          <td data-label="Esperado" className={ui.number}>{formatMoney(row.closure?.expectedCash ?? row.expectedCash,row.currencyCode)}</td>
          {closed?<><td data-label="Contado" className={ui.number}>{counted===null?'—':formatMoney(counted,row.currencyCode)}</td>
            <td data-label="Diferencia" className={`${ui.number} ${ui.strong}`}>{difference===null?'—':difference==='0.00'?<span className={ui.positive}>Coincide</span>
              :<span className={difference.startsWith('-')?ui.negative:undefined}>{formatMoney(difference,row.currencyCode)}</span>}</td></>:null}
        </tr>;})}</tbody>
    </table>
  </section>;
}

function shiftStatusName(status: CashSession['status']): string {
  return status==='OPEN'?'Abierto':status==='CLOSING'?'Cerrando':status==='CONFLICTED'?'Con conflicto':'Cerrado';
}
