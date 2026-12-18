/* global window, document, sessionStorage, getComputedStyle, URL */
// eslint-disable-next-line @typescript-eslint/no-unused-expressions
async page => {
  const check = (condition, message) => { if (!condition) throw new Error(message); };
  const org = '11111111-1111-4111-8111-111111111111';
  const branch = '22222222-2222-4222-8222-222222222222';
  const north = '44444444-4444-4444-8444-444444444444';
  const requests = [], trendRequests = [];
  let role = 'OWNER', empty = false, failure = false;
  const timezone = 'America/Argentina/Buenos_Aires';
  const summary = { role: 'OWNER', branchIds: [branch], sales: { net: '542000.00', count: 68, averageTicket: '7970.59' },
    expenses: { net: '118000.00' }, purchases: { net: '260200.00' }, operatingResult: { amount: '424000.00', label: 'Resultado operativo' },
    paymentMethods: [{ method: 'CASH', total: '236000.00' }, { method: 'TRANSFER', total: '190000.00' }, { method: 'DEBIT_CARD', total: '116000.00' }],
    topItems: [{ itemId: 'i1', name: 'Coca-Cola 2,25 L', quantity: '42.000', total: '126000.00' }, { itemId: 'i2', name: 'Pan francés', quantity: '30.500', total: '61000.00' },
      { itemId: 'i3', name: 'Yerba mate con palo elaborada suave 1 kg', quantity: '18.000', total: '81000.00' }, { itemId: 'i4', name: 'Leche entera', quantity: '12.000', total: '19200.00' }],
    lowStock: [{ branchId: branch, itemId: 'i1', name: 'Azúcar 1 kg', quantity: '2.000', minimum: '8.000' },
      { branchId: branch, itemId: 'i2', name: 'Aceite de girasol 900 ml', quantity: '0.000', minimum: '4.000' },
      { branchId: north, itemId: 'i3', name: 'Fideos 500 g', quantity: '-1.000', minimum: '4.000' }], cashSessions: [],
    cashSummary: [{ branchId: branch, status: 'OPEN', count: 1, expectedCash: '86000.00' }] };
  const previous = { ...summary, sales: { net: '484000.00', count: 61, averageTicket: '7934.43' }, expenses: { net: '126000.00' },
    operatingResult: { amount: '358000.00', label: 'Resultado operativo' } };
  const amounts = [62, 58, 71, 84, 93, 128, 46];
  const trendsFor = params => {
    const hourly = params.get('groupBy') === 'HOUR', points = [];
    if (hourly) for (let hour = 0; hour < 24; hour++) points.push({ date: params.get('from'), hour,
      amount: empty || hour < 9 || hour > 21 ? '0.00' : `${hour * 1500}.00`, count: empty || hour < 9 || hour > 21 ? 0 : 3 });
    else for (let day = Date.parse(params.get('from')); day <= Date.parse(params.get('to')); day += 86_400_000) points.push({
      date: new Date(day).toISOString().slice(0, 10), amount: empty ? '0.00' : `${amounts[points.length % 7]}000.00`, count: empty ? 0 : 9 });
    return { currency: 'ARS', points };
  };
  // Sunday noon in Buenos Aires: the whole week has sales.
  await page.clock.setFixedTime(new Date('2026-10-11T15:00:00Z'));
  await page.addInitScript(id => sessionStorage.setItem('uco-active-organization', id), org);
  await page.route('**/api/v1/**', route => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace('/api/v1', '');
    const json = value => route.fulfill({ json: value });
    if (path === '/auth/csrf') return json({ csrfToken: 'csrf' });
    // Like ui-critical: the session keeps its organization, and nothing here writes.
    if (route.request().method() !== 'GET') return route.fulfill({ status: 409, contentType: 'application/problem+json', json: { type: 'about:blank', title: 'Conflicto', status: 409, code: 'VERSION_CONFLICT', detail: 'Sin cambios.', traceId: 'dashboard-test' } });
    if (path === '/organizations') return json({ organizations: [{ organizationId: org, organizationName: 'Almacén del Valle', role }] });
    if (path === '/branches') return json({ actorRole: role, branches: [{ id: branch, name: 'Centro', status: 'ACTIVE', version: 1 }, { id: north, name: 'Norte', status: 'ACTIVE', version: 1 }] });
    if (path === '/organizations/settings') return json({ role, profile: { displayName: 'Almacén del Valle', address: '', email: '', phone: '' }, timezone, currency: 'ARS', version: 1 });
    if (path === '/sales/checkout-context') return json({ sessions: [{ id: org, deviceId: org, registerName: 'Caja principal' }], paymentMethods: ['CASH'] });
    if (path === '/sales') return json({ items: [{ id: org, branchId: branch, status: 'CONFIRMED', total: '125.00', currency: 'ARS', confirmedAt: '2026-10-09T12:00:00Z' }], nextCursor: null });
    if (path === '/sales/trends') { trendRequests.push(Object.fromEntries(url.searchParams)); return json(trendsFor(url.searchParams)); }
    if (path === '/dashboard') {
      const query = Object.fromEntries(url.searchParams);
      requests.push(query);
      if (failure) return route.fulfill({ status: 409, contentType: 'application/problem+json', json: { type: 'about:blank', title: 'Conflicto', status: 409, code: 'LOAD_FAILED', detail: 'No pudimos actualizar el resumen.', instance: '/dashboard', traceId: 'dashboard-test' } });
      if (role === 'EMPLOYEE') return json({ role, branchIds: [branch], catalog: [], inventory: [] });
      if (role === 'CASHIER') return json({ role, branchIds: [branch], sales: summary.sales, cashSessions: [] });
      if (empty) return json({ ...summary, sales: { net: '0.00', count: 0, averageTicket: '0.00' }, expenses: { net: '0.00' }, purchases: { net: '0.00' }, operatingResult: { amount: '0.00', label: 'Resultado operativo' }, paymentMethods: [], topItems: [], lowStock: [], cashSummary: [] });
      return json(query.to === '2026-10-04T15:00:00.000Z' ? previous : summary);
    }
    throw new Error(`Unhandled dashboard fixture: ${path}`);
  });
  const source = await (await page.request.get('http://127.0.0.1:4179/apps/web/node_modules/axe-core/axe.min.js')).text();
  const scans = [];
  const scan = async (state, capture = false) => {
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(source => {
      const script = document.createElement('script'); script.nonce = document.querySelector('script[nonce]')?.nonce ?? '';
      script.textContent = source; document.head.append(script);
    }, source);
    const violations = await page.evaluate(async () => (await window.axe.run(document)).violations.map(v => ({ id: v.id, nodes: v.nodes.map(n => n.target) })));
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    const { width } = page.viewportSize();
    // Every row of shortcuts fills the list: none is left alone beside an empty space.
    const loose = await page.evaluate(() => {
      const list = document.querySelector('nav[aria-label="¿Qué querés hacer?"] ul');
      if (!list) return ['missing'];
      const edge = list.getBoundingClientRect(), rows = new Map();
      for (const item of list.children) {
        const box = item.getBoundingClientRect(), top = Math.round(box.top), row = rows.get(top);
        rows.set(top, { left: Math.min(row?.left ?? box.left, box.left), right: Math.max(row?.right ?? box.right, box.right), last: item.textContent });
      }
      return [...rows.values()].filter(row => Math.abs(row.left - edge.left) > 1 || Math.abs(row.right - edge.right) > 1).map(row => row.last);
    });
    if (capture) await page.screenshot({ path: `output/playwright/captures/d10-${state}-${width}.png`, fullPage: true });
    check(!violations.length && !overflow && !loose.length, JSON.stringify({ state, width, violations, overflow, loose }));
    scans.push({ state, width, passed: true });
  };
  const settled = async () => {
    await page.getByRole('button', { name: 'Actualizar', exact: true }).waitFor();
    await page.waitForFunction(() => ![...document.querySelectorAll('[role="status"]')].some(node => /Cargando/.test(node.textContent)));
  };
  const period = page.getByLabel('Período', { exact: true });
  const asked = (from, to) => requests.some(request => request.from === from && request.to === to);
  await page.goto('http://localhost:3001/workspace');
  const sales = page.getByRole('region', { name: 'Ventas', exact: true });
  await sales.getByText(/542\.000,00/).first().waitFor();
  await sales.getByText('frente a la semana pasada a esta altura').waitFor();
  await settled();
  check(asked('2026-10-05T03:00:00.000Z', '2026-10-12T03:00:00.000Z'), 'The week must use organization midnight');
  check(asked('2026-09-28T03:00:00.000Z', '2026-10-04T15:00:00.000Z'), 'The comparison must stop at the same elapsed time');
  check(await sales.getByText('Subió 12 %').count() === 1, 'Change against the previous week is missing');
  for (const width of [1440, 1024, 768, 390]) { await page.setViewportSize({ width, height: 1000 }); await scan('week', true); }
  // Bars work with a tap and with the arrow keys.
  const bars = sales.getByRole('group').getByRole('button');
  const chosen = () => page.locator('[data-selected-sales]').innerText();
  check(await bars.count() === 7, 'One bar per day');
  await bars.nth(0).click();
  check(/62\.000,00/.test(await chosen()), 'Choosing a bar must show its amount');
  await page.keyboard.press('ArrowRight');
  check(/58\.000,00/.test(await chosen()), 'Arrow keys must move between bars');
  check(await bars.nth(1).evaluate(element => element === document.activeElement && getComputedStyle(element).outlineStyle !== 'none'), 'Keyboard focus is missing on bars');
  await page.getByText('Ver más detalles', { exact: true }).click();
  await page.getByRole('region', { name: 'Cómo te pagaron' }).waitFor();
  await scan('details', true);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await scan('details', true);
  for (const [choice, from, to, count] of [['month', '2026-10-01T03:00:00.000Z', '2026-11-01T03:00:00.000Z', 31], ['day', '2026-10-11T03:00:00.000Z', '2026-10-12T03:00:00.000Z', 14]]) {
    await period.selectOption(choice);
    await page.waitForFunction(count => document.querySelectorAll('[aria-label^="Ventas por"] button').length === count, count);
    await settled();
    check(asked(from, to), `${choice} sent the wrong period`);
    for (const width of [1440, 390]) { await page.setViewportSize({ width, height: 1000 }); await scan(choice, true); }
  }
  await period.selectOption('custom');
  await page.getByLabel('Desde', { exact: true }).fill('2026-02-15');
  await page.getByLabel('Hasta', { exact: true }).fill('2026-02-14');
  const calls = requests.length;
  await page.getByRole('button', { name: 'Aplicar período', exact: true }).click();
  await page.locator('main').getByRole('alert').waitFor();
  check(requests.length === calls, 'A reversed period must not reach the API');
  await scan('invalid-custom', true);
  await page.getByLabel('Hasta', { exact: true }).fill('2026-02-15');
  await page.getByRole('button', { name: 'Aplicar período', exact: true }).click();
  await page.getByText('15 de feb de 2026', { exact: true }).waitFor();
  await settled();
  check(asked('2026-02-15T03:00:00.000Z', '2026-02-16T03:00:00.000Z'), 'Custom period must include its final date');
  const charts = trendRequests.length;
  await period.selectOption('all');
  await page.getByText(/El gráfico muestra hasta 31 días/).waitFor();
  await settled();
  check(trendRequests.length === charts && !requests.at(-1).from && !requests.at(-1).to, 'All history must clear dates and skip the chart');
  await scan('all');
  await page.getByLabel('Sucursal', { exact: true }).selectOption(branch);
  await sales.waitFor();
  await settled();
  check(requests.at(-1).branchId === branch, 'Branch filter must reach the API');
  await period.selectOption('week');
  await sales.getByRole('group', { name: /^Ventas por/ }).waitFor();
  await settled();
  check(trendRequests.at(-1).branchId === branch, 'Branch filter must reach the chart');
  empty = true;
  await page.getByRole('button', { name: 'Actualizar', exact: true }).click();
  await page.getByText('Sin ventas en este período.').waitFor();
  await settled();
  await scan('empty', true);
  failure = true;
  await page.getByRole('button', { name: 'Actualizar', exact: true }).click();
  await page.getByRole('button', { name: 'Reintentar', exact: true }).waitFor();
  check(await sales.count() === 0, 'Failed refresh must not present old statistics as current');
  await scan('error');
  failure = false; empty = false;
  for (const nextRole of ['CASHIER', 'EMPLOYEE']) {
    role = nextRole; trendRequests.length = 0; await page.goto('http://localhost:3001/workspace');
    await page.getByRole('heading', { name: nextRole === 'CASHIER' ? 'Mis turnos de caja' : 'Catálogo e inventario', exact: true }).waitFor();
    await settled();
    check(await page.getByText(/Más vendidos|Ver más detalles|Ventas menos gastos/).count() === 0, 'Restricted role must not show business totals');
    if (nextRole === 'EMPLOYEE') check(await period.count() === 0 && !trendRequests.length, 'Employee must not expose sales');
    for (const width of [1440, 1024, 768, 390]) { await page.setViewportSize({ width, height: 1000 }); await scan(nextRole.toLowerCase(), true); }
  }
  await page.unroute('**/api/v1/**');
  return { passed: true, scans, note: 'API fixtures prove presentation and request filters; backend authorization remains covered by existing PostgreSQL suites.' };
}
