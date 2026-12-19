/* global window, document, getComputedStyle, sessionStorage, URL */
// eslint-disable-next-line @typescript-eslint/no-unused-expressions
async page => {
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') pageErrors.push(message.text()); });
  page.on('response', response => { if (response.status() === 404) pageErrors.push(`404 ${response.url()}`); });
  const selection = new URL(page.url()).searchParams.get('verifyRoutes')?.split(',')
    ?? /* __UI_VERIFY_ROUTES__ */ null;
  const verifyCards = new URL(page.url()).searchParams.has('verifyCards')
    || /* __UI_VERIFY_CARDS__ */ false;
  // D09: a business with one branch gets the short menu.
  const singleBranch = /* __UI_SINGLE_BRANCH__ */ false;
  const check = (value, message) => { if (!value) throw new Error(message); };
  const org = '11111111-1111-4111-8111-111111111111', branch = '22222222-2222-4222-8222-222222222222';
  const item = '33333333-3333-4333-8333-333333333333';
  const chicken = '55555555-5555-4555-8555-555555555555';
  const branches = [{ id: branch, name: 'Centro', status: 'ACTIVE', version: 1 },
    { id: '44444444-4444-4444-8444-444444444444', name: 'Norte', status: 'ACTIVE', version: 1 }].slice(0, singleBranch ? 1 : 2);
  const catalog = { items: [{ id: item, name: 'Manzanas', type: 'PRODUCT', status: 'ACTIVE', baseUnit: 'UNIT',
    price: '125.00', priceVersion: 1, sku: 'MAN', barcode: null, trackInventory: true, version: 1 }], categories: [] };
  const stocks = [{ branchId: branch, itemId: item, itemName: 'Manzanas', baseUnit: 'UNIT', quantity: '2.000', threshold: '3.000', lowStock: true }];
  const dashboard = { role: 'OWNER', branchIds: [branch], sales: { net: '125.00', count: 2, averageTicket: '62.50' },
    expenses: { net: '20.00' }, purchases: { net: '30.00' }, operatingResult: { amount: '105.00', label: 'Resultado operativo' },
    paymentMethods: [{ method: 'CASH', total: '125.00' }], topItems: [{ itemId: item, name: 'Manzanas', quantity: '2.000', total: '125.00' }],
    lowStock: [{ branchId: branch, itemId: item, name: 'Manzanas', quantity: '2.000', minimum: '3.000' }],
    cashSessions: [], cashSummary: [{ branchId: branch, status: 'OPEN', count: 1, expectedCash: '125.00' }] };
  let failReads = false;
  let membershipReads = 0;
  await page.context().setOffline(false);
  await page.addInitScript(id => sessionStorage.setItem('uco-active-organization', id), org);
  await page.route('**/api/v1/**', route => {
    const path = new URL(route.request().url()).pathname.replace('/api/v1', '');
    const json = value => route.fulfill({ json: value });
    const problem = () => route.fulfill({ status: 409, contentType: 'application/problem+json', json: {
      type: 'about:blank', title: 'Conflicto', status: 409, code: 'VERSION_CONFLICT', detail: 'Otra persona modificó los datos. Volvé a cargar.', traceId: 'ui-test' } });
    if (path === '/auth/csrf') return json({ csrfToken: 'csrf' });
    if (route.request().method() !== 'GET') return problem();
    if (path === '/organizations') {
      membershipReads++;
      return json({ organizations: [{ organizationId: org, organizationName: 'Uco', role: 'OWNER' }] });
    }
    if (path === '/branches') return json({ actorRole: 'OWNER', branches });
    if (failReads) return problem();
    if (path === '/organizations/settings') return json({ role: 'OWNER', profile: { displayName: 'Uco', address: '', email: '', phone: '' }, timezone: 'America/Argentina/Buenos_Aires', currency: 'ARS', version: 1 });
    if (path === '/users/management') return json({ actorRole: 'OWNER', branches, memberships: [], invitations: [] });
    if (path === '/catalog/items' || path === '/catalog/items/manage') return json(catalog);
    if (path === '/catalog/items/similar') return json({ names: [] });
    if (path === '/catalog/categories' || path.startsWith('/expense-categories')) return json({ categories: [{ id: item, name: 'General', status: 'ACTIVE', version: 1 }] });
    if (path === '/customers' || path === '/suppliers') return json({ items: [], nextCursor: null });
    if (path.endsWith('/cash-registers')) return json({ cashRegisters: [{ id: item, branchId: branch, name: 'Mostrador', status: 'ACTIVE', version: 1 }] });
    if (path === '/organizations/payment-methods') return json({ paymentMethods: ['CASH', 'DEBIT_CARD', 'CREDIT_CARD', 'TRANSFER', 'QR'].map(method => ({ method, enabled: true })) });
    if (path === '/inventory/stocks') return json({ stocks, nextCursor: null });
    if (path === '/inventory/adjustments') return json({ adjustments: [], nextCursor: null });
    if (path === '/inventory/transfers') return json({ transfers: [], nextCursor: null });
    if (path === '/sales/checkout-context') return json({ sessions: [], paymentMethods: ['CASH', 'TRANSFER'] });
    if (path === '/cash-sessions') return json({ actorUserId: org, registers: [], devices: [], sessions: [], nextCursor: null });
    if (path === '/sales/trends' || path === '/purchases/trends') return json({ currency: 'ARS', points: [{ date: '2026-10-09', amount: '125.00', count: 1 }] });
    if (path === '/sales') return json({ items: [{ id: item, branchId: branch, status: 'CONFIRMED', total: '125.00', currency: 'ARS', confirmedAt: '2026-10-09T12:00:00Z' }], nextCursor: null });
    if (path === `/sales/${item}`) return json({ id: item, branchId: branch, status: 'CONFIRMED',
      total: '12350.00', currency: 'ARS', confirmedAt: '2026-02-14T13:35:00Z', canCancel: false,
      cancellation: null, items: [{ name: 'Pollo', quantity: '1.235', unitPrice: '10000.00', lineTotal: '12350.00' }], payments: [] });
    if (path === '/purchases') return json({ items: [{ id: item, branchId: branch, status: 'PAID', total: '80.00', currency: 'ARS', supplierName: 'Proveedor', confirmedAt: '2026-10-09T12:00:00Z', items: [{ itemName: 'Producto', quantity: '2', lineTotal: '80.00' }] }], nextCursor: null });
    if (path === '/dashboard') return json(dashboard);
    if (path === '/audit') return json({ items: [{ id: item, actorUserId: org, branchId: branch, entityType: 'sale', entityId: item, action: 'CONFIRMED', occurredAt: '2026-10-09T12:00:00Z' }], nextCursor: null });
    if (path.startsWith('/reports/sales-by-product')) {
      const params = new URL(route.request().url()).searchParams;
      const from = params.get('from') ?? '2026-02-14';
      const to = params.get('to') ?? '';
      const hourly = Date.parse(to) - Date.parse(from) === 86_400_000;
      const point = { label: hourly ? `${from}T10:00` : from, count: '1', amount: '12350.00' };
      if (path.endsWith(chicken)) return json({ points: [{ ...point, quantity: '1.235' }], nextCursor: null,
        items: [{ saleId: item, branchId: branch, occurredAt: `${from}T13:35:00Z`, quantity: '1.235', amount: '12350.00' }] });
      return json({ currency: 'ARS', stockMode: 'historical', points: [point], nextCursor: null,
        paymentMethods: [{ method: 'CASH', total: '12350.00' }],
        items: [{ itemId: chicken, name: 'Pollo', unit: 'FRACTIONAL', quantity: '1.235', count: '1', amount: '12350.00', stock: '18.125' }] });
    }
    if (path.startsWith('/reports/')) return json({ dataset: 'sales', items: [{ id: item, branchId: branch, occurredAt: '2026-10-09T12:00:00Z', status: 'CONFIRMED', total: '125.00', currencyCode: 'ARS' }], nextCursor: null });
    if (path.includes('/deactivation-blockers')) return json({ sessions: '0', pending: '0', conflicts: '0', uncertainty: '0' });
    throw new Error(`Unhandled UI fixture ${path}`);
  });
  const source = await (await page.request.get('http://127.0.0.1:4179/apps/web/node_modules/axe-core/axe.min.js')).text();
  const scan = async (route, width, state) => {
    try {
    await page.evaluate(source => {
      const script = document.createElement('script'); script.nonce = document.querySelector('script[nonce]')?.nonce ?? '';
      script.textContent = source; document.head.append(script);
    }, source);
    await page.evaluate(() => document.fonts.ready);
    const violations = await page.evaluate(async () => (await window.axe.run(document)).violations.map(v => ({ id: v.id, nodes: v.nodes.map(n => n.target) })));
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    const focus = [];
    await page.locator('body').click({ position: { x: 1, y: 1 } });
    for (let index = 0; index < 100; index++) {
      await page.keyboard.press('Tab');
      const current = await page.evaluate(() => {
        const element = document.activeElement, style = getComputedStyle(element);
        return { tag: element.tagName, name: element.getAttribute('aria-label') || element.textContent?.trim().slice(0, 50) || element.id,
          visible: element.getBoundingClientRect().height > 0, indicated: style.outlineStyle !== 'none' && style.outlineWidth !== '0px' || style.boxShadow !== 'none' };
      });
      if (current.tag === 'BODY') break;
      focus.push(current);
    }
    const result = { route, width, state, violations, overflow, focus };
    result.passed = !violations.length && !overflow && focus.length > 0 && focus.every(v => v.visible && v.indicated);
    return result;
    } catch (error) {
      throw new Error(`${route} ${width} ${state}: ${error.message}; ${JSON.stringify(pageErrors)}; ${page.url()}`, { cause: error });
    }
  };
  const results = [];
  const routes = ['/login', '/forgot-password', '/reset-password?token=test', '/accept-invitation?token=test', '/platform/organizations/new', '/organizations/select',
    '/workspace', '/workspace/settings', '/workspace/users', '/workspace/branches', '/workspace/catalog', '/workspace/catalog/categories',
    '/workspace/catalog/items', '/workspace/expense-categories', '/workspace/customers', '/workspace/suppliers', '/workspace/cash-registers',
    '/workspace/payment-methods', '/workspace/inventory', '/workspace/inventory/adjustments', '/workspace/inventory/transfers', '/workspace/pos',
    '/workspace/sales', '/workspace/purchases', '/workspace/expenses', '/workspace/audit', '/workspace/reports'];
  for (const route of routes.filter(route => !selection || selection.includes(route))) {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(`http://localhost:3001${route}`);
    try {
      await page.getByRole('heading', { level: 1 }).first().waitFor({ timeout: 20000 });
    } catch (error) {
      throw new Error(`${route}: ${error.message}; visible page: ${(await page.locator('body').innerText()).slice(0, 1000)}`, { cause: error });
    }
    await page.waitForFunction(() => ![...document.querySelectorAll('[role="status"]')].some(e => e.textContent?.startsWith('Cargando')), undefined, { timeout: 20000 });
    if (route.startsWith('/workspace/catalog') || route.startsWith('/workspace/inventory')) {
      const primary = page.getByRole('navigation', { name: 'Navegación principal' });
      const section = page.getByRole('navigation', { name: 'Catálogo e inventario' });
      check(await primary.getByRole('link', { name: 'Productos', exact: true }).getAttribute('aria-current') === 'page',
        `Main section is not active on ${route}`);
      check(await primary.getByRole('link', { name: 'Inventario', exact: true }).count() === 0,
        `Inventory still appears as a separate section on ${route}`);
      const sectionLabel = route.endsWith('/categories') ? 'Categorías'
        : route.endsWith('/items') ? 'Productos'
          : route.endsWith('/adjustments') ? 'Historial de ajustes'
            : route.endsWith('/transfers') ? 'Transferencias'
              : 'Productos';
      check(await section.getByRole('link', { name: sectionLabel }).getAttribute('aria-current') === 'page',
        `Section destination is not active on ${route}`);
    }
    for (const width of [1440, 1024, 768, 390]) {
      await page.setViewportSize({ width, height: 1000 }); results.push(await scan(route, width, 'loaded'));
      if (singleBranch && route.startsWith('/workspace')) {
        const menu = await page.getByRole('navigation', { name: 'Navegación principal', includeHidden: true }).getByRole('link', { includeHidden: true }).allInnerTexts();
        check(menu.length === 11 && !menu.includes('Sucursales') && menu.includes('Ajustes'), `Simple menu differs on ${route}: ${menu}`);
        await page.screenshot({ path: `output/playwright/captures/d09-${route.split('/').at(-1)}-${width}.png`, fullPage: true });
      }
      if (verifyCards) {
        if (route === '/workspace') {
          for (const label of ['Cantidad de ventas', 'Venta promedio', 'Gastos', 'Ventas menos gastos'])
            check(await page.getByRole('heading', { name: label, exact: true }).count() === 1, `Missing textual metric ${label}`);
          for (const [title, text] of [['Más vendidos', 'Manzanas2 · $ 125,00'], ['Para reponer', 'ManzanasCentroQuedan 2']]) {
            const section = page.locator('section').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
            check((await section.locator('dl, ul').first().innerText()).replace(/\s+/g, '') === text.replace(/\s+/g, ''), `Text alternative differs: ${title}`);
          }
        }
        if (route === '/workspace/reports' || route === '/workspace/audit') {
          check(await page.getByRole('table').count() === 1, 'Missing semantic table');
          const columns = await page.getByRole('columnheader').count();
          check(columns === (route === '/workspace/reports' && !singleBranch ? 6 : 5), 'Mobile headers disappeared from accessible tree');
          const cells = await page.locator('tbody td').evaluateAll(cells => cells.map(cell => ({
            label: cell.getAttribute('data-label'), before: getComputedStyle(cell, '::before').content,
            display: getComputedStyle(cell).display, text: cell.textContent })));
          check(cells.length === columns && cells.every(cell => cell.label && cell.text), 'Cards lost labels or values');
          if (width === 390) {
            check(await page.locator('tbody tr').evaluate(row => getComputedStyle(row).display === 'grid'), 'Mobile row is not a card');
            check(cells.every(cell => cell.display === 'flex' && cell.before === `"${cell.label}"`), 'Mobile cell label differs from column header');
          }
        }
        if (route === '/workspace/inventory') {
          const card = page.getByRole('listitem').filter({ hasText: 'Manzanas' });
          check(await card.count() === 1 && /Disponible: 2 unidades/.test(await card.innerText()) && /Mínimo: 3(?:\s|$)/.test(await card.innerText()) && /Alerta: Stock bajo/.test(await card.innerText()), 'Stock card lost values or non-color warning');
        }
        await page.screenshot({ path: `output/playwright/t226-${route.split('/').at(-1)}-${width}.png`, fullPage: true });
      }
    }
    if (route === '/workspace/catalog') {
      check(await page.getByRole('heading', { name: 'Inventario', exact: true }).count() === 1, 'Product workspace missing');
      const productRow = page.locator('tbody tr').filter({ hasText: 'Manzanas' });
      const stockWarning = productRow.getByText('Stock bajo', { exact: true });
      await stockWarning.waitFor();
      check(await stockWarning.count() === 1 && await stockWarning.isVisible(), 'Branch stock alert missing from products');
      check(await page.getByRole('textbox', { name: 'Nombre de Manzanas' }).count() === 0, 'Product details start open');
      await page.getByRole('button', { name: 'Editar Manzanas' }).waitFor();
      check(await page.getByRole('button', { name: 'Cambiar precio de Manzanas' }).count() === 0, 'Price action outside editor');
      await page.getByRole('button', { name: 'Editar Manzanas' }).click();
      check(await page.getByRole('textbox', { name: 'Precio nuevo de Manzanas' }).count() === 1, 'Price field missing');
      check(await page.getByText('Eliminar Manzanas', { exact: true }).count() === 1, 'Product deletion missing');
      await page.getByRole('textbox', { name: 'Nombre de Manzanas' }).waitFor();
      results.push(await scan(route, 390, 'edit-open'));
      await page.getByRole('button', { name: 'Nuevo producto', exact: true }).click();
      await page.getByRole('textbox', { name: 'Nombre del ítem nuevo' }).waitFor();
      results.push(await scan(route, 390, 'create-open'));
    }
    const submit = page.locator('form button[type="submit"]').first();
    if (await submit.count() && await submit.isEnabled()) {
      await submit.focus(); await page.keyboard.press('Enter');
      results.push(await scan(route, 390, 'submit-or-validation'));
    }
  }
  if (!selection || selection.includes('/workspace/suppliers')) {
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.goto('http://localhost:3001/workspace/suppliers');
      await page.getByRole('heading', { name: 'Proveedores', exact: true }).waitFor();
      const timeOrigin = await page.evaluate(() => window.performance.timeOrigin);
      const reads = membershipReads;
      if (width === 390) await page.getByRole('button', { name: 'Ver todas las secciones' }).click();
      const menu = page.getByRole('navigation', { name: 'Navegación principal' });
      await menu.getByRole('link', { name: 'Clientes', exact: true }).press('Enter');
      await page.getByRole('heading', { name: 'Clientes', exact: true }).waitFor();
      check(await page.evaluate(() => window.performance.timeOrigin) === timeOrigin, `Workspace navigation reloaded the document at ${width}px`);
      check(membershipReads === reads, `Workspace navigation requested the current context again at ${width}px`);
    }
  }
  if (!selection || (selection.includes('/workspace/reports') && selection.includes('/workspace/sales'))) {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('http://localhost:3001/workspace/sales');
    await page.goto('http://localhost:3001/workspace/reports');
    const receipt = page.getByRole('button', { name: /^Ver qué se vendió en / });
    await receipt.waitFor();
    await page.getByRole('cell', { name: 'Vigente' }).click();
    const lines = page.getByRole('group', { name: /^Detalle de la venta / });
    await lines.getByText('1,235 × $ 10.000,00').waitFor();
    for (const width of [1280, 768, 390]) {
      await page.setViewportSize({ width, height: 900 });
      results.push(await scan('/workspace/reports', width, 'receipt-detail'));
      await page.screenshot({ path: `output/playwright/captures/report-receipt-${width}.png`, fullPage: true });
    }
    await receipt.press('Enter');
    await lines.waitFor({ state: 'detached' });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('http://localhost:3001/workspace/sales');
    const reportLink = page.getByRole('link', { name: 'Ver ventas por producto' });
    check((await reportLink.getAttribute('href')).includes(`branchId=${branch}`), 'Sales link did not preserve branch');
    await reportLink.press('Enter');
    await page.getByRole('heading', { name: 'Productos vendidos' }).waitFor();
    check(await page.getByLabel('Período del reporte').inputValue() === 'date', 'Sales link did not preserve the selected day');
    await page.getByLabel('Día del reporte').fill('2026-02-14');
    await page.getByRole('region', { name: 'Productos más vendidos' }).getByRole('listitem').filter({ hasText: 'Pollo' }).waitFor();
    await page.getByRole('button', { name: 'Ver ventas de Pollo' }).press('Enter');
    const detail = page.getByRole('region', { name: 'Ventas de Pollo' });
    await detail.getByText(/10:35/).waitFor();
    await page.getByRole('region', { name: 'Resumen de ventas' }).getByText('$ 12.350,00', { exact: true }).first().waitFor();
    await page.getByRole('region', { name: 'Cantidad vendida de Pollo' }).getByText('Máximo: 1,235').waitFor();
    for (const width of [1280, 768, 390]) {
      await page.setViewportSize({ width, height: 900 });
      results.push(await scan('/workspace/reports', width, 'sales-by-product'));
      await page.locator('body').click({ position: { x: 1, y: 1 } });
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: `output/playwright/captures/sales-by-product-${width}.png`, fullPage: true });
    }
    await detail.getByRole('link', { name: /Ver venta/ }).press('Enter');
    await page.getByRole('heading', { level: 2, name: /^Venta / }).waitFor();
    await page.getByText('Pollo · 1,24 × $ 10.000,00 = $ 12.350,00').waitFor();
  }
  failReads = true;
  await page.goto('http://localhost:3001/workspace/reports');
  await page.getByRole('button', { name: 'Reintentar', exact: true }).waitFor({ timeout: 20000 });
  await page.getByRole('heading', { level: 1, name: 'Reportes' }).waitFor();
  results.push(await scan('/workspace/reports', 390, 'server-error'));
  await page.unroute('**/api/v1/**');
  const failures = results.filter(result => !result.passed);
  if (failures.length) throw new Error(JSON.stringify(failures));
  return { passed: failures.length === 0, browser: page.context().browser().version(), pages: results.length,
    failures, coverage: results.map(({ route, width, state, passed }) => ({ route, width, state, passed })) };
}
