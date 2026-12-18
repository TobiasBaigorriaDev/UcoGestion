import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { CatalogReadData } from '../catalog/catalog-read';
import { CartLines, type Cart } from './pos-cart';
import { CounterCatalog } from './counter-catalog';
import type { SaleQuote } from './sales-api';
import styles from './pos.module.css';
import ui from './counter.module.css';

export function Counter({ cart, categories, quote, canPay, locked, register, options, totals, children }: {
  cart: Cart; categories: CatalogReadData['categories']; quote: SaleQuote['quote'] | undefined;
  canPay: boolean; locked: boolean; register: ReactNode; options: ReactNode; totals: ReactNode; children: ReactNode;
}) {
  const [paying, setPaying] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const previous = useRef(false);
  useEffect(() => {
    const view = root.current;
    if (!view) return;
    const search = view.querySelector<HTMLInputElement>('input[type="search"]');
    if (paying !== previous.current) {
      if (paying) {
        panel.current?.focus({ preventScroll: true });
        panel.current?.scrollIntoView?.({ block: 'nearest' });
      }
      else search?.focus();
      previous.current = paying;
    }
    const shortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey ||
        event.shiftKey || view.closest('[hidden], [inert]')) return;
      if (event.key === 'F10') {
        event.preventDefault();
        if (!event.repeat && !paying && canPay) setPaying(true);
      } else if (event.key === 'F2' && !paying) {
        event.preventDefault(); search?.focus(); search?.select();
      } else if (event.key === 'Escape' && paying && !locked && !(event.target instanceof HTMLSelectElement)) {
        event.preventDefault(); setPaying(false);
      }
    };
    document.addEventListener('keydown', shortcut);
    return () => document.removeEventListener('keydown', shortcut);
  }, [paying, locked, canPay]);
  return <div ref={root} className={ui.counter} data-paying={paying}>
    <section className={`${styles.panel} ${ui.ticket}`} aria-labelledby="current-sale">
      <div className={ui.ticketHead}><h2 id="current-sale">Venta actual</h2>
        <span role="status">{cart.lines.length} {cart.lines.length === 1 ? 'ítem' : 'ítems'}</span>
      </div>
      <div className={ui.scroll}>
        <div inert={locked}>{register}</div>
        <div className={ui.lines} tabIndex={paying ? 0 : undefined} role="group" aria-label="Productos de la venta">
          <CartLines cart={cart} quote={quote} reviewing={paying} />
        </div>
        <div inert={locked}>{options}</div>
      </div>
      <div className={ui.footer}>
        {totals}
        {paying ? <button className={styles.secondary} type="button" disabled={locked} onClick={() => setPaying(false)}>
          Volver a productos <kbd aria-hidden="true">Esc</kbd></button>
          : <button type="button" aria-keyshortcuts="F10" className={styles.primary} disabled={!canPay}
            onClick={() => setPaying(true)}>Cobrar <kbd aria-hidden="true">F10</kbd></button>}
      </div>
    </section>
    <div hidden={paying} className={ui.products}><CounterCatalog cart={cart} categories={categories} /></div>
    {paying ? <div className={ui.review} tabIndex={-1} ref={panel}>{children}</div> : null}
  </div>;
}
