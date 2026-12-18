import type { NavigationGroup, NavigationItem } from '../../components/app-shell';
import { isCatalogInventoryPage } from '../catalog/catalog-inventory-navigation';

export type WorkspaceRole = 'OWNER' | 'ADMIN' | 'CASHIER' | 'EMPLOYEE';

/** Simple mode: a business with a single branch sees only the daily sections (D09). */
type NavigationOptions = Readonly<{ simple?: boolean }>;
export type SettingsLink = NavigationItem & Readonly<{ hint: string }>;

/** Sections that leave the menu in simple mode and stay reachable from Ajustes. */
export function settingsLinks(role: WorkspaceRole | undefined): SettingsLink[] {
  const sells = role !== 'EMPLOYEE';
  const manages = role === 'OWNER' || role === 'ADMIN';
  return [
    ...(manages ? [
      { href: '/workspace/users', label: 'Usuarios', icon: 'users', hint: 'Quién entra y qué puede hacer.' },
      { href: '/workspace/payment-methods', label: 'Medios de pago', icon: 'card', hint: 'Cómo te pueden pagar.' },
      { href: '/workspace/expense-categories', label: 'Categorías de gasto', icon: 'tag', hint: 'Para ordenar tus gastos.' },
    ] satisfies SettingsLink[] : []),
    ...(sells ? [{ href: '/workspace/offline', label: 'Vender sin internet', icon: 'device', hint: 'Habilitar este equipo y su PIN.' } satisfies SettingsLink] : []),
    { href: '/workspace/branches', label: 'Sucursales', icon: 'pin', hint: 'Si tenés más de un local.' },
    ...(sells ? [{ href: '/workspace/cash-registers', label: 'Cajas registradoras', icon: 'banknote', hint: 'Si cobrás en más de un puesto.' } satisfies SettingsLink] : []),
    ...(manages ? [{ href: '/workspace/audit', label: 'Auditoría', icon: 'shield', hint: 'Quién hizo qué y cuándo.' } satisfies SettingsLink] : []),
  ];
}

function simpleNavigation(role: WorkspaceRole | undefined): { groups: NavigationGroup[]; primary: NavigationItem[] } {
  const sells = role !== 'EMPLOYEE';
  const home: NavigationItem = { href: '/workspace', label: 'Inicio', icon: 'home' };
  const sell: NavigationItem = { href: '/workspace/pos', label: 'Vender', icon: 'counter' };
  const cash: NavigationItem = { href: '/workspace/cash-sessions', label: 'Caja', icon: 'wallet' };
  const products: NavigationItem = { href: '/workspace/catalog', label: 'Productos', icon: 'package' };
  const purchases: NavigationItem = { href: '/workspace/purchases', label: 'Compras', icon: 'truck' };
  return { primary: sells ? [home, sell, cash] : [home, products, purchases], groups: [
    { label: 'Todos los días', items: [home,
      ...(sells ? [sell, { href: '/workspace/sales', label: 'Ventas', icon: 'receipt' } satisfies NavigationItem, cash] : []),
      products, { href: '/workspace/customers', label: 'Clientes', icon: 'users' }] },
    { label: 'Más', items: [...(role === 'CASHIER' ? [] : [purchases]),
      ...(sells ? [{ href: '/workspace/expenses', label: 'Gastos', icon: 'banknote' } satisfies NavigationItem] : []),
      { href: '/workspace/suppliers', label: 'Proveedores', icon: 'store' },
      { href: '/workspace/reports', label: 'Reportes', icon: 'chart' }] },
    { label: 'Ajustes', items: [{ href: '/workspace/settings', label: 'Ajustes', icon: 'sliders' }] },
  ] };
}

/** Menu grouped by the task a shop owner has in mind; visibility still mirrors backend roles. */
export function workspaceNavigation(role: WorkspaceRole | undefined, { simple = false }: NavigationOptions = {}): {
  groups: NavigationGroup[]; primary: NavigationItem[];
} {
  if (simple) return simpleNavigation(role);
  const sells = role !== 'EMPLOYEE';
  const manages = role === 'OWNER' || role === 'ADMIN';
  const home: NavigationItem = { href: '/workspace', label: 'Inicio', icon: 'home' };
  const counter: NavigationItem = { href: '/workspace/pos', label: 'Mostrador', icon: 'counter' };
  const shift: NavigationItem = { href: '/workspace/cash-sessions', label: 'Turno de caja', icon: 'wallet' };
  const products: NavigationItem = { href: '/workspace/catalog', label: 'Productos', icon: 'package' };
  const purchases: NavigationItem = { href: '/workspace/purchases', label: 'Compras', icon: 'truck' };
  const groups: NavigationGroup[] = [
    { label: 'Inicio', items: [home] },
    ...(sells ? [{ label: 'Vender', items: [counter, { href: '/workspace/sales', label: 'Ventas', icon: 'receipt' }] } satisfies NavigationGroup] : []),
    ...(sells ? [{ label: 'Caja', items: [shift,
      { href: '/workspace/cash-registers', label: 'Cajas registradoras', icon: 'banknote' },
      { href: '/workspace/offline', label: 'Sin conexión', icon: 'device' }] } satisfies NavigationGroup] : []),
    { label: 'Stock', items: [products, ...(role === 'CASHIER' ? [] : [purchases])] },
    { label: 'Clientes y proveedores', items: [
      { href: '/workspace/customers', label: 'Clientes', icon: 'users' },
      { href: '/workspace/suppliers', label: 'Proveedores', icon: 'store' }] },
    { label: 'Dinero', items: [
      ...(sells ? [{ href: '/workspace/expenses', label: 'Gastos', icon: 'banknote' } satisfies NavigationItem] : []),
      { href: '/workspace/reports', label: 'Reportes', icon: 'chart' }] },
    { label: 'Ajustes', items: [
      { href: '/workspace/settings', label: 'Negocio', icon: 'sliders' },
      { href: '/workspace/branches', label: 'Sucursales', icon: 'pin' },
      ...(manages ? [
        { href: '/workspace/users', label: 'Usuarios', icon: 'users' },
        { href: '/workspace/payment-methods', label: 'Medios de pago', icon: 'card' },
        { href: '/workspace/expense-categories', label: 'Categorías de gasto', icon: 'tag' },
        { href: '/workspace/audit', label: 'Auditoría', icon: 'shield' },
      ] satisfies NavigationItem[] : [])] },
  ];
  return { groups, primary: sells ? [home, counter, shift] : [home, products, purchases] };
}

export function workspaceCurrentPath(page: string, { simple = false }: NavigationOptions = {}): string {
  if (page === 'home') return '/workspace';
  if (simple && settingsLinks('OWNER').some(link => link.href === `/workspace/${page}`)) return '/workspace/settings';
  return isCatalogInventoryPage(page) ? '/workspace/catalog' : `/workspace/${page}`;
}
