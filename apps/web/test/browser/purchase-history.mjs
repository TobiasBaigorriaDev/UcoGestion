/* global document, window, URL */
// eslint-disable-next-line @typescript-eslint/no-unused-expressions
async page => {
  const check = (value, message) => { if (!value) throw new Error(message); };
  const origin = new URL(page.url()).origin;
  check((await page.request.post(`${origin}/api/v1/auth/login`, { headers: { Origin: origin },
    data: { email: 'purchase-history-browser@example.com', password: 'correct-password' } })).status() === 204,
  'Login failed');
  await page.reload();
  const history = page.getByRole('region', { name: 'Historial de compras' });
  await history.getByText('Bodega Sur').waitFor();
  const trends = page.locator('details', { hasText: 'Ver la evolución del período' });
  await trends.getByText('Ver la evolución del período').click();
  await trends.locator('svg polyline').first().waitFor();
  check(await trends.locator('svg polyline').count() === 2, 'Purchase trends are not line charts');
  const summary = page.getByRole('region', { name: 'Resumen de compras' });
  check(await summary.getByText('$ 14,50', { exact: true }).count() === 2, 'Purchase summary is wrong');
  check(await history.getByText('Cajas × 2').count() === 1, 'Historic products missing');
  await history.getByRole('button', { name: /^Ver compra a Bodega Sur/ }).focus();
  await page.keyboard.press('Enter');
  const detail = page.getByRole('region', { name: 'Detalle de compra' });
  await detail.getByText('Bodega Sur').waitFor();
  check(await detail.getByText(/Cajas/).count() === 1, 'Historic detail missing');
  // The form opens on demand and keeps what was typed when it is closed.
  await page.getByRole('button', { name: 'Nueva compra' }).click();
  await page.getByRole('textbox', { name: 'Cantidad', exact: true }).fill('2,5');
  await page.getByRole('textbox', { name: 'Costo unitario', exact: true }).fill('1.500,50');
  await page.getByText('$ 3.751,25', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Cerrar formulario' }).click();
  check(!await page.getByRole('textbox', { name: 'Cantidad', exact: true }).isVisible(), 'Purchase form stays open');
  await page.getByRole('button', { name: 'Nueva compra' }).click();
  check(await page.getByRole('textbox', { name: 'Cantidad', exact: true }).inputValue() === '2,5', 'Purchase draft was lost');
  const axeSource = await (await page.request.get(`${origin}/apps/web/node_modules/axe-core/axe.min.js`)).text();
  await page.addScriptTag({ content: axeSource });
  for (const width of [390, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `Overflow at ${width}`);
    if (width === 1280) {
      const layout = await page.evaluate(() => {
        const quantity = document.querySelector('#purchase-quantity-0')?.getBoundingClientRect();
        const cost = document.querySelector('#purchase-cost-0')?.getBoundingClientRect();
        const reason = document.querySelector('#purchase-cancel-reason')?.getBoundingClientRect();
        return { quantityY: quantity?.y, costY: cost?.y, reasonWidth: reason?.width, reasonHeight: reason?.height };
      });
      check(layout.quantityY === layout.costY && layout.reasonWidth && layout.reasonWidth > 300
        && layout.reasonHeight && layout.reasonHeight >= 100,
      `Purchase form wastes desktop space: ${JSON.stringify(layout)}`);
    }
    await page.screenshot({ path: `output/playwright/purchase-history-${width}.png`, fullPage: true });
    const violations = await page.evaluate(async () => (await window.axe.run(document)).violations);
    check(violations.length === 0, `Accessibility at ${width}: ${JSON.stringify(violations.map(violation => ({
      id: violation.id, nodes: violation.nodes.map(node => node.target),
    })))}`);
  }
  await history.getByRole('button', { name: 'Anuladas' }).click();
  await history.getByText('No hay compras para estos filtros.').waitFor();
  check(await detail.count() === 0, 'Changing the filter must close the detail');
  await history.getByRole('button', { name: 'Todas', exact: true }).click();
  await history.getByText('Bodega Sur').waitFor();
  await page.getByRole('button', { name: 'Personalizado' }).click();
  await history.getByLabel('Desde').fill('2024-01-01');
  await history.getByLabel('Hasta').fill('2024-01-01');
  await history.getByRole('button', { name: 'Aplicar fechas' }).click();
  await history.getByText('No hay compras para estos filtros.').waitFor();
  return { passed: true, backend: 'real NestJS/PostgreSQL runtime', widths: [390, 768, 1280] };
}
