import { useRef, useState } from 'react';
import { NavIcon } from '../../components/nav-icons';
import { formatMoney } from '../../lib/format';
import { formatSaleQuantity } from '../../lib/format-stock-quantity';
import { CategoryIcon } from '../catalog/components/category-icon';
import type { CatalogReadData } from '../catalog/catalog-read';
import type { Cart } from './pos-cart';
import styles from './counter.module.css';

// Generic illustrations, never a representation of a particular brand or SKU.
const illustrations: Record<string, string> = {
  yerba: 'mate', leche: 'milk', galletitas: 'cookies', arroz: 'rice', agua: 'water', gaseosa: 'soda',
  aceite: 'oil', fideos: 'pasta', azúcar: 'sugar', azucar: 'sugar', detergente: 'detergent', lavandina: 'bleach', queso: 'cheese',
};

export function CounterCatalog({ cart, categories }: { cart: Cart; categories: CatalogReadData['categories'] }) {
  const [filter, setFilter] = useState('');
  const [scanOnly, setScanOnly] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const { available, matches, query, setQuery, term, lines, error, setError } = cart;
  const byId = new Map(categories.map(category => [category.id, category]));
  const used = new Set(available.map(item => item.categoryId));
  const active = term || !used.has(filter) ? '' : filter;
  const products = term ? matches : available.filter(item => !active || item.categoryId === active);
  const quantities = new Map(lines.map(line => [line.itemId, line.quantity]));
  const focusSearch = () => {
    if (window.matchMedia?.('(pointer: fine)').matches) input.current?.focus();
  };
  return <section className={styles.catalog} aria-label="Productos del mostrador">
    <div className={styles.tools}>
      <div className={styles.search}>
        <label htmlFor="counter-search" className={styles.sr}>{scanOnly ? 'Código de barras' : 'Buscar producto'}</label>
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
        <input id="counter-search" ref={input} type="search" aria-keyshortcuts="F2" autoComplete="off" value={query}
          placeholder={scanOnly ? 'Escaneá el código de barras' : 'Buscar por nombre, SKU o código de barras'}
          onChange={event => { setQuery(event.target.value); setError(''); }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Escape') { setQuery(''); setError(''); setScanOnly(false); }
            if (event.key !== 'Enter' || event.repeat) return;
            if (scanOnly) { event.preventDefault(); cart.scan(query.trim()); setQuery(''); }
            else cart.addFirstMatch(event);
          }} />
        <kbd aria-hidden="true">F2</kbd>
      </div>
      <button type="button" className={styles.scan} aria-pressed={scanOnly} onClick={() => {
        setScanOnly(!scanOnly); setQuery(''); setError(''); input.current?.focus();
      }}><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M3 7V4h4m10 0h4v3M3 17v3h4m10 0h4v-3M6 9v6m4-6v6m3-6v6m5-6v6"/></svg>
        {scanOnly ? 'Buscar' : 'Escanear'}</button>
    </div>
    {error ? <p role="alert" className={styles.error}>{error}</p> : null}
    <div role="group" aria-label="Categorías" className={styles.tabs}>
      {[{ id: '', name: 'Todos', icon: undefined }, ...categories.filter(category => used.has(category.id))].map(category =>
        <button key={category.id} type="button" aria-pressed={active === category.id} onClick={() => {
          setFilter(category.id); setQuery(''); setError(''); focusSearch();
        }}>{category.id ? <CategoryIcon icon={category.icon} /> : <NavIcon name="grid" />}{category.name}</button>)}
    </div>
    <ul className={styles.tiles} aria-label={term ? 'Resultados de búsqueda' : 'Productos'}>
      {products.map(item => {
        const quantity = quantities.get(item.id);
        const word = item.name.trim().toLocaleLowerCase('es').split(/\s+/)[0] ?? '';
        const art = item.type === 'PRODUCT' && Object.hasOwn(illustrations, word) ? illustrations[word] : undefined;
        const icon = byId.get(item.categoryId ?? '')?.icon;
        return <li key={item.id}><button type="button" aria-label={`Agregar ${item.name}`}
          data-added={quantities.has(item.id)} onClick={() => { cart.add(item); focusSearch(); }}>
          {art ? <img width="94" height="82" src={`/icons/products/${art}.svg`} alt="" />
            : <CategoryIcon icon={icon ?? 'package'} className={styles.fallback} />}
          <span>{item.name}</span><strong>{formatMoney(item.price ?? '')}</strong>
          {quantity && cart.valid ? <span className={styles.badge}>×{formatSaleQuantity(quantity)}</span> : null}
        </button></li>;
      })}
      {!products.length ? <li className={styles.empty}>{term ? 'No hay productos para esa búsqueda.' : 'No hay productos disponibles.'}</li> : null}
    </ul>
  </section>;
}
