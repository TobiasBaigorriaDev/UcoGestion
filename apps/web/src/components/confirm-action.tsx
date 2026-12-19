'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

import styles from './confirm-action.module.css';

/**
 * Irreversible action with an in-place second step: no modal, the question appears where the
 * button was, explains the consequence and keeps "No, volver" as the default focus.
 */
export function ConfirmAction({ label, confirmLabel, busyLabel, busy = false, disabled = false, onConfirm, children }: {
  label: string; confirmLabel: string; busyLabel?: string; busy?: boolean; disabled?: boolean;
  onConfirm: () => void; children: ReactNode;
}) {
  const [asking, setAsking] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  useEffect(() => {
    if (!asking && returnFocus.current) { trigger.current?.focus(); returnFocus.current = false; }
  }, [asking]);
  const close = () => { returnFocus.current = true; setAsking(false); };
  if (!asking) return <button ref={trigger} type="button" className={styles.trigger} disabled={disabled || busy}
    onClick={() => setAsking(true)}>{busy && busyLabel ? busyLabel : label}</button>;
  return <ConfirmQuestion title={`¿${label}?`} confirmLabel={busy && busyLabel ? busyLabel : confirmLabel} busy={busy}
    onBack={close} onConfirm={() => { setAsking(false); onConfirm(); }}>{children}</ConfirmQuestion>;
}

/** The second step on its own, for actions that start in a row menu. */
export function ConfirmQuestion({ title, confirmLabel, busy = false, onBack, onConfirm, children }: {
  title: string; confirmLabel: string; busy?: boolean; onBack: () => void; onConfirm: () => void; children: ReactNode;
}) {
  const back = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  useEffect(() => { back.current?.focus(); }, []);
  return <div role="group" aria-labelledby={titleId} className={styles.question}
    onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); onBack(); } }}>
    <p id={titleId} className={styles.title}>{title}</p>
    <div className={styles.consequence}>{children}</div>
    <div className={styles.actions}>
      <button ref={back} type="button" className={styles.back} onClick={onBack}>No, volver</button>
      <button type="button" className={styles.confirm} disabled={busy} onClick={onConfirm}>{confirmLabel}</button>
    </div>
  </div>;
}
