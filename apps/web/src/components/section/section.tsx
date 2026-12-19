'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

import { NavIcon, type NavIconName } from '../nav-icons';
import styles from './section.module.css';

/** Shared layout of the business sections (D11): heading, summary, toolbar and table look the same everywhere. */
export const sectionStyles = styles;

export function PageHeader({ id, title, subtitle, children }: {
  id?: string; title: string; subtitle?: ReactNode; children?: ReactNode;
}) {
  return <header className={styles.header}>
    <div><h1 id={id}>{title}</h1>{subtitle ? <p>{subtitle}</p> : null}</div>
    {children ? <div className={styles.headerActions}>{children}</div> : null}
  </header>;
}

/** Primary action of the section. It doubles as the toggle of the form it opens. */
export function CreateButton({ label, open, controls, onClick }: {
  label: string; open: boolean; controls: string; onClick: () => void;
}) {
  return <button type="button" className={styles.primary} aria-expanded={open} aria-controls={controls} onClick={onClick}>
    <NavIcon name={open ? 'close' : 'plus'} className={styles.buttonIcon} />{open ? 'Cerrar formulario' : label}
  </button>;
}

export type Metric = Readonly<{ label: string; value: ReactNode; detail?: ReactNode; icon?: NavIconName; tone?: 'primary' | 'warning' | 'danger' }>;

/** Headline figures: one strip with dividers, or a card per figure. */
export function Metrics({ label, items, strip = false }: { label: string; items: readonly Metric[]; strip?: boolean }) {
  return <section aria-label={label}>
    <dl className={strip ? styles.metricStrip : styles.metricCards}>
      {items.map(item => <div key={item.label}>
        <dt>{item.label}</dt>
        <dd data-tone={item.tone}>{item.value}{item.icon
          ? <span className={styles.metricIcon}><NavIcon name={item.icon} /></span> : null}</dd>
        {item.detail ? <dd className={styles.metricDetail}>{item.detail}</dd> : null}
      </div>)}
    </dl>
  </section>;
}

export function SearchField({ id, label, placeholder, value, onChange }: {
  id: string; label: string; placeholder: string; value: string; onChange: (value: string) => void;
}) {
  return <div className={styles.search}>
    <label htmlFor={id} className={styles.hidden}>{label}</label>
    <NavIcon name="search" className={styles.searchIcon} />
    <input id={id} type="search" placeholder={placeholder} value={value} onChange={event => onChange(event.target.value)} />
  </div>;
}

/** Compact select whose label is spoken but not drawn; the first option already names the filter. */
export function FilterSelect({ id, label, value, options, onChange }: {
  id: string; label: string; value: string; options: readonly { value: string; label: string }[]; onChange: (value: string) => void;
}) {
  return <div className={styles.select}>
    <label htmlFor={id} className={styles.hidden}>{label}</label>
    <select id={id} value={value} onChange={event => onChange(event.target.value)}>
      {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  </div>;
}

/** One choice out of a few: `pills` filter a list, `solid` picks a period, `tabs` switch content, `segment` switches a chart. */
export function Choices<T extends string>({ label, value, options, onChange, variant = 'pills' }: {
  label: string; value: T | null; options: readonly { value: T; label: string }[]; onChange: (value: T) => void;
  variant?: 'pills' | 'solid' | 'tabs' | 'segment';
}) {
  return <div className={styles[variant]} role="group" aria-label={label}>
    {options.map(option => <button key={option.value} type="button" aria-pressed={value === option.value}
      onClick={() => onChange(option.value)}>{option.label}</button>)}
  </div>;
}

export type Tone = 'success' | 'warning' | 'danger' | 'neutral' | 'violet' | 'blue';

export function Pill({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={styles.pill} data-tone={tone}>{children}</span>;
}

/** The same name always gets the same colour, whatever the order of the list. */
export function toneFor(text: string, tones: readonly Tone[]): Tone {
  let hash = 0;
  for (const character of text) hash = (hash * 31 + (character.codePointAt(0) ?? 0)) % 9973;
  return tones[hash % tones.length] ?? 'neutral';
}

export function InitialsAvatar({ name }: { name: string }) {
  const words = name.trim().split(/\s+/);
  const initials = [words[0], words.length > 1 ? words.at(-1) : undefined].map(word => [...word ?? ''][0] ?? '').join('');
  return <span className={styles.avatar} data-tone={toneFor(name, ['success', 'violet', 'warning'])} aria-hidden="true">
    {initials.toLocaleUpperCase('es')}</span>;
}

/** "•••" with the less frequent actions of a row. Children are plain buttons. */
export function RowMenu({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [above, setAbove] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setOpen(false); trigger.current?.focus(); }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape); };
  }, [open]);
  return <div ref={root} className={styles.menu}>
    <button ref={trigger} type="button" className={styles.iconButton} aria-expanded={open} aria-controls={id} aria-label={label}
      onClick={event => {
        // Opens upwards when the list would fall below the window.
        setAbove(window.innerHeight - event.currentTarget.getBoundingClientRect().bottom < 200);
        setOpen(!open);
      }}><NavIcon name="more" /></button>
    {open ? <div id={id} role="group" aria-label={label} className={styles.menuList} data-above={above}
      onClick={event => { if (event.target instanceof Element && event.target.closest('button')) setOpen(false); }}>
      {children}</div> : null}
  </div>;
}
