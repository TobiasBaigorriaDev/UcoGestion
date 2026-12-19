'use client';

import { useState, type KeyboardEvent } from 'react';

import type { SaleQuote } from './sales-api';
import { formatSaleQuantity } from '../../lib/format-stock-quantity';
import { BarcodeCapture } from '../catalog/components/barcode-capture';
import type { CatalogReadData } from '../catalog/catalog-read';
import { formatMoney } from '../../lib/format';
import styles from './pos.module.css';

type Item = CatalogReadData['items'][number];
export type CartLine = { itemId: string; quantity: string };

const QUICK_PRODUCTS = 12;

function quantityError(value: string, unit: Item['baseUnit']): string | null {
  if (unit === 'UNIT' && !/^[1-9]\d*$/.test(value)) return 'Ingresá una cantidad entera positiva.';
  if (unit === 'FRACTIONAL' && !/^(?:0|[1-9]\d*)(?:\.\d{1,3})?$/.test(value)) {
    return 'Ingresá una cantidad positiva con hasta tres decimales.';
  }
  if (unit === 'FRACTIONAL' && !/[1-9]/.test(value)) return 'Ingresá una cantidad mayor que cero.';
  return null;
}

/** Whole-unit step; invalid text stays untouched so its validation message remains visible. */
function stepUnits(value: string, delta: 1n | -1n): string {
  if (!/^[1-9]\d*$/.test(value)) return value;
  const next = BigInt(value) + delta;
  return next < 1n ? value : next.toString();
}

/** Cuora Max ST profile: 27, five PLU digits, five gram digits, EAN-13 check digit. */
function decodeScaleBarcode(barcode: string): { plu: string; grams: bigint } | null | undefined {
  if (!/^27\d{11}$/.test(barcode)) return undefined;
  const weightedSum = Array.from(barcode).reduce((sum, digit, index) =>
    sum + Number(digit) * (index % 2 === 0 ? 1 : 3), 0);
  const plu = barcode.slice(2, 7);
  const grams = BigInt(barcode.slice(7, 12));
  if (weightedSum % 10 !== 0 || plu === '00000' || grams === 0n) return null;
  return { plu, grams };
}

export function useCart(items: readonly Item[], onLinesChange?: (lines: readonly CartLine[]) => void) {
  const [query, setQuery] = useState('');
  const [lines, setLines] = useState<CartLine[]>([]);
  const [error, setError] = useState('');
  const available = items.filter((item) => item.status === 'ACTIVE' && item.price !== null);
  const term = query.trim().toLocaleLowerCase();
  const matches = available.filter((item) => term !== '' && (item.name.toLocaleLowerCase().includes(term) ||
    item.sku?.toLocaleLowerCase().includes(term) || item.barcode?.toLocaleLowerCase().includes(term)));
  const validCart = (cart: readonly CartLine[]) => cart.every(line => {
    const item = available.find(candidate => candidate.id === line.itemId);
    return item && !quantityError(line.quantity, item.baseUnit);
  });
  const publish = (next: CartLine[]) => {
    setLines(next);
    onLinesChange?.(validCart(next) ? next : []);
  };
  const add = (item: Item) => {
    const current = lines.find((line) => line.itemId === item.id);
    setQuery('');
    if (current && item.baseUnit === 'UNIT') {
      setError('');
      publish(lines.map((line) => line.itemId === item.id ? { ...line, quantity: stepUnits(line.quantity, 1n) } : line));
      return;
    }
    if (current) {
      setError(`${item.name} ya está en el carrito. Ajustá su cantidad.`);
      return;
    }
    setError('');
    publish([...lines, { itemId: item.id, quantity: '1' }]);
  };
  const addWeight = (item: Item, grams: bigint) => {
    const current = lines.find((line) => line.itemId === item.id);
    if (current && quantityError(current.quantity, item.baseUnit)) {
      setError(`Corregí la cantidad de ${item.name} antes de escanear más peso.`);
      return;
    }
    const [whole = '0', decimals = ''] = (current?.quantity ?? '0').split('.');
    const totalGrams = BigInt(whole) * 1000n + BigInt(decimals.padEnd(3, '0')) + grams;
    const kilograms = (totalGrams / 1000n).toString();
    if (kilograms.length > 17) {
      setError(`El peso total de ${item.name} supera el máximo admitido.`);
      return;
    }
    const quantity = `${kilograms}.${(totalGrams % 1000n).toString().padStart(3, '0')}`;
    setError('');
    publish(current ? lines.map((line) => line.itemId === item.id ? { ...line, quantity } : line)
      : [...lines, { itemId: item.id, quantity }]);
  };
  const addByBarcode = (barcode: string) => {
    const fixedItem = available.find((item) => item.barcode?.toLocaleUpperCase() === barcode.toLocaleUpperCase());
    if (fixedItem) {
      add(fixedItem);
      return true;
    }
    const weight = decodeScaleBarcode(barcode);
    if (weight === undefined) return false;
    setQuery('');
    if (weight === null) {
      setError('El código de la balanza es inválido. Revisá el ticket y volvé a escanearlo.');
      return true;
    }
    const [item, duplicate] = available.filter((candidate) => candidate.sku?.padStart(5, '0') === weight.plu);
    if (duplicate) setError(`Hay más de un producto con el PLU ${weight.plu}. Revisá sus SKU.`);
    else if (item?.type !== 'PRODUCT' || item.baseUnit !== 'FRACTIONAL') {
      setError(`No encontramos un producto pesable disponible con el PLU ${weight.plu}. Revisá el SKU y el precio.`);
    } else addWeight(item, weight.grams);
    return true;
  };
  const addFirstMatch = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    if (!term || addByBarcode(query.trim())) return;
    const first = matches[0];
    if (first) add(first);
    else setError('No hay productos disponibles para esa búsqueda.');
  };
  const scan = (barcode: string) => {
    if (!addByBarcode(barcode)) setError('No encontramos un producto disponible con ese código. Revisá el código o buscá por nombre.');
  };
  return { items, available, query, setQuery, term, matches, lines, valid: validCart(lines),
    error, setError, add, addFirstMatch, scan, publish };
}

export type Cart = ReturnType<typeof useCart>;

export function CartLines({ cart, quote, reviewing = false }: {
  cart: Cart; quote?: SaleQuote['quote'] | undefined; reviewing?: boolean;
}) {
  const { items, lines, setError, publish } = cart;
  return lines.length ? <ul className={styles.cart} aria-label="Carrito">{lines.map((line) => {
      const item = items.find((candidate) => candidate.id === line.itemId);
      const priced = quote?.lines.find(entry => entry.itemId === line.itemId);
      if (!item) return <li key={line.itemId}><span role="alert">Producto no disponible</span>
        <button type="button" onClick={() => publish(lines.filter(entry => entry !== line))}>Quitar</button></li>;
      const invalid = quantityError(line.quantity, item.baseUnit);
      const update = (quantity: string) => { setError(''); publish(lines.map((entry) => entry.itemId === item.id
        ? { ...entry, quantity } : entry)); };
      return <li key={line.itemId}>
        <div className={styles.lineItem}><strong>{item.name}</strong>
          <span>{reviewing ? `${formatSaleQuantity(line.quantity)} × ` : ''}
            {priced ? formatMoney(priced.unitPrice, quote?.currency) : item.price ? formatMoney(item.price) : ''}
            {item.baseUnit === 'FRACTIONAL' ? ' por unidad de medida' : ' c/u'}</span></div>
        {priced ? <strong className={styles.lineAmount}>{formatMoney(priced.lineTotal, quote?.currency)}</strong> : null}
        {!reviewing ? <><div className={styles.quantity}>
          <label htmlFor={`quantity-${item.id}`} className={styles.quantityLabel}>Cantidad de {item.name}</label>
          {item.baseUnit === 'UNIT' ? <button type="button" className={styles.stepper} aria-label={`Restar una unidad de ${item.name}`}
            disabled={line.quantity === '1'} onClick={() => update(stepUnits(line.quantity, -1n))}>−</button> : null}
          <input id={`quantity-${item.id}`} inputMode={item.baseUnit === 'UNIT' ? 'numeric' : 'decimal'} value={line.quantity}
            aria-invalid={invalid !== null} aria-describedby={invalid ? `quantity-error-${item.id}` : undefined}
            onChange={(event) => update(event.target.value)} />
          {item.baseUnit === 'UNIT' ? <button type="button" className={styles.stepper} aria-label={`Sumar una unidad de ${item.name}`}
            onClick={() => update(stepUnits(line.quantity, 1n))}>+</button> : null}
          {invalid ? <p id={`quantity-error-${item.id}`} role="alert" className={styles.error}>{invalid}</p> : null}
        </div>
        <button type="button" className={styles.remove} onClick={() => publish(lines.filter((entry) => entry.itemId !== item.id))}
          aria-label={`Quitar ${item.name}`}>Quitar</button></> : null}
      </li>;
    })}</ul> : <p className={styles.empty}>El carrito está vacío. Tocá un producto, buscalo o escaneá su código.</p>;
}

export function PosCart({ items, onLinesChange }: {
  items: readonly Item[];
  onLinesChange?: (lines: readonly CartLine[]) => void;
}) {
  const cart = useCart(items, onLinesChange);
  const { query, setQuery, term, matches, lines, error, add, addFirstMatch, scan } = cart;
  const quick = [...cart.available].sort((left, right) => left.name.localeCompare(right.name, 'es')).slice(0, QUICK_PRODUCTS);
  const productButton = (item: Item) => <button type="button" className={styles.productButton} onClick={() => add(item)}
    aria-label={`Agregar ${item.name}`}>
    <span className={styles.productName}>{item.name}</span>
    <span className={styles.productPrice}>{item.price ? formatMoney(item.price) : ''}</span>
  </button>;
  return <section className={styles.panel} aria-labelledby="pos-cart-heading">
    <h2 id="pos-cart-heading">Carrito</h2>
    <div className={styles.searchFields}>
      <div><label htmlFor="pos-search">Buscar producto</label>
        <input id="pos-search" type="search" value={query} onChange={(event) => setQuery(event.target.value)}
          onKeyDown={addFirstMatch} placeholder="Nombre, SKU o código" aria-describedby="pos-search-hint" autoComplete="off" />
        <p id="pos-search-hint" className={styles.hint}>Enter agrega el primer resultado.</p></div>
      <BarcodeCapture onScan={scan} />
    </div>
    {error ? <p role="alert" className={styles.error}>{error}</p> : null}
    {term ? <ul className={styles.productGrid} aria-label="Resultados de búsqueda">
      {matches.length ? matches.map((item) => <li key={item.id}>{productButton(item)}</li>)
        : <li className={styles.empty}>No hay productos disponibles para esa búsqueda.</li>}
    </ul> : null}
    <CartLines cart={cart} />
    <p role="status" className={styles.status}>{lines.length} {lines.length === 1 ? 'ítem' : 'ítems'} en el carrito.</p>
    {!term && quick.length ? <ul className={styles.productGrid} aria-label="Productos">
      {quick.map((item) => <li key={item.id}>{productButton(item)}</li>)}
    </ul> : null}
  </section>;
}
