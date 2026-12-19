'use client';

import { useEffect,useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { ErrorSummary } from '../../components/error-summary';
import { CashOperations,cashError } from './cash-operations';
import { findLocalCashDevice,loadCashWorkspace,type CashView,type CashSession } from './cash-api';
import { CashClosing } from './cash-closing';
import { CashExceptional } from './cash-exceptional';
import { Choices,PageHeader,sectionStyles as ui } from '../../components/section/section';

const views=[{value:'ACTIVE',label:'Abiertos'},{value:'FINAL',label:'Cerrados'},{value:'PENDING_REVIEW',label:'Con diferencias'}] as const;

export function CashWorkspace({organizationId,branchId,role}:{organizationId:string;branchId:string;role:'OWNER'|'ADMIN'|'CASHIER'|'EMPLOYEE'}) {
  const [view,setView]=useState<CashView>('ACTIVE');
  const query=useInfiniteQuery({queryKey:['cash-workspace',organizationId,branchId,view],initialPageParam:undefined as string|undefined,
    queryFn:({pageParam})=>loadCashWorkspace(organizationId,branchId,{view,...(pageParam?{cursor:pageParam}:{})}),
    getNextPageParam:page=>page.nextCursor ?? undefined,
    enabled:role!=='EMPLOYEE',refetchOnWindowFocus:true});
  const first=query.data?.pages[0],sessions=query.data?.pages.flatMap(page=>page.sessions) ?? [];
  const [device,setDevice]=useState<string|undefined>(),[loadingDevice,setLoadingDevice]=useState(true);
  useEffect(()=>{
    let current=true;
    if (first) void findLocalCashDevice(organizationId,[...first.devices].sort((a,b)=>
      Number(sessions.some(row=>row.deviceId===b.id))-Number(sessions.some(row=>row.deviceId===a.id)))).then(id=>{if(current)setDevice(id);})
      .catch(()=>{if(current)setDevice(undefined);}).finally(()=>{if(current)setLoadingDevice(false);});
    return ()=>{current=false;};
  },[organizationId,query.data]); // Pages share a server-authorized device list.
  if (role==='EMPLOYEE') return <p role="status">Tu rol no opera la caja.</p>;
  if (query.error) return <div className={ui.page}><PageHeader title="Turno de caja"/><ErrorSummary error={cashError(query.error)}/>
    <div><button type="button" className={ui.secondary} onClick={()=>void query.refetch()}>Volver a cargar cajas</button></div></div>;
  function reload(status?:CashSession['status']) {
    if(status==='CLOSED' || status==='CLOSED_CONFLICT_RESOLVED' || status==='CLOSED_WITH_UNRECOVERED_DEVICE')setView('FINAL');
    else void query.refetch();
  }
  const viewSelector=<Choices variant="tabs" label="Ver turnos" value={view} options={views} onChange={setView}/>;
  return <div className={ui.page}>
    {!first || loadingDevice?<><PageHeader title="Turno de caja"/>{viewSelector}<p role="status">Cargando turnos y este equipo…</p></>:<CashOperations viewSelector={viewSelector} view={view}
      key={`${organizationId}:${branchId}:${first.actorUserId}:${device ?? 'unbound'}:${view}`} organizationId={organizationId} branchId={branchId} role={role}
      data={{...first,sessions}} localDeviceId={device} onReload={()=>reload()}
      sessionActions={session=>session.status==='CONFLICTED' || session.status==='CLOSED_WITH_UNRECOVERED_DEVICE'
        || session.deviceStatus==='UNRECOVERABLE' && (session.status==='OPEN' || session.status==='CLOSING')
        ?<CashExceptional key={session.id} organizationId={organizationId} branchId={branchId} actorUserId={first.actorUserId}
          role={role} session={session} localDeviceId={device} onReload={reload}/>
        :<CashClosing key={session.id} organizationId={organizationId} actorUserId={first.actorUserId}
          role={role} session={session} localDeviceId={device} onReload={reload}/>}/>}
    {query.hasNextPage?<div><button type="button" className={ui.secondary} disabled={query.isFetchingNextPage} onClick={()=>void query.fetchNextPage()}>Cargar más turnos</button></div>:null}
  </div>;
}
