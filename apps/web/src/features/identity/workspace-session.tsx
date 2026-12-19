'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { logout } from './auth-flow';
import { useIdentityContext } from './identity-context';
import styles from './management.module.css';
import { RemoteProvider } from './remote-provider';

export function WorkspaceSession({ children }: { children: ReactNode }) {
  const [retired, setRetired] = useState(() => typeof window !== 'undefined' && !!localStorage.getItem('uco:logout-pending'));
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => useIdentityContext.subscribe((state, previous) => {
    if (state.activeOrganizationId && state.activeOrganizationId !== previous.activeOrganizationId &&
      !localStorage.getItem('uco:logout-pending')) setRetired(false);
  }), []);

  useEffect(() => {
    if (localStorage.getItem('uco:logout-pending')) setRetired(true);
    const retire = () => setRetired(true);
    const storage = (event: StorageEvent) => {
      if (event.key === 'uco:identity-retired' || event.key === 'uco:logout-pending') retire();
    };
    window.addEventListener('uco:identity-retired', retire);
    window.addEventListener('storage', storage);
    return () => {
      window.removeEventListener('uco:identity-retired', retire);
      window.removeEventListener('storage', storage);
    };
  }, []);

  async function exit() {
    setRetired(true);
    setBusy(true);
    setFailed(false);
    try {
      await logout();
      window.location.assign('/login');
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  if (retired) return <section className={styles.page}>
    <h1>Acceso local cerrado</h1>
    <p>Las entregas pendientes continúan sin mostrar información privada.</p>
    {failed || localStorage.getItem('uco:logout-pending') ? <p role="alert">Falta confirmar el cierre de sesión con el servidor. Recuperá la conexión y reintentá.</p> : null}
    <button type="button" disabled={busy} onClick={() => void exit()}>Confirmar cierre de sesión</button>
    <a href="/login">Iniciar sesión</a>
  </section>;

  return <>
    <div className={styles.sessionBar} role="region" aria-label="Cuenta">
      <button type="button" onClick={() => void exit()}>Cerrar sesión</button>
    </div>
    <RemoteProvider>{children}</RemoteProvider>
  </>;
}
