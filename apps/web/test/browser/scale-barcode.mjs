/* global URL */
// eslint-disable-next-line @typescript-eslint/no-unused-expressions
async page => {
  const origin = new URL(page.url()).origin;
  const login = await page.request.post(`${origin}/api/v1/auth/login`, {
    headers: { Origin: origin },
    data: { email: 'sale-id-browser@example.com', password: 'correct-password' },
  });
  if (login.status() !== 204) throw new Error('Scale barcode browser login failed');
  await page.reload();

  const scan = async (input, barcode) => {
    await input.pressSequentially(barcode);
    await input.press('Enter');
  };
  await scan(page.getByLabel('Buscar producto'), '2700123012505');
  await page.locator('[data-total]').filter({ hasText: /^\$\s15\.000,00$/ }).waitFor();
  await page.getByRole('button', { name: 'Escanear', exact: true }).click();
  const scanner = page.getByLabel('Código de barras');
  await scan(scanner, '2700123003756');
  await page.locator('[data-total]').filter({ hasText: /^\$\s19\.500,00$/ }).waitFor();
  await scan(scanner, '2700123012506');
  await page.getByRole('alert').filter({ hasText: 'El código de la balanza es inválido.' }).waitFor();
  await page.getByRole('button', { name: 'Cobrar', exact: true }).click();
  await page.getByRole('button', { name: 'Cobrar todo con Efectivo' }).click();
  await page.getByRole('button', { name: 'Confirmar venta', exact: true }).click();
  await page.getByText('Venta confirmada', { exact: true }).waitFor();

  const offline = await page.context().newPage();
  await offline.goto(page.url());
  await offline.getByRole('button', { name: 'Venta offline', exact: true }).click();
  await offline.getByLabel('PIN sin conexión', { exact: true }).fill('offline-pin');
  await offline.getByRole('button', { name: 'Autorizar este equipo y crear PIN' }).click();
  await offline.getByLabel('Caja', { exact: true }).selectOption({ label: 'Caja balanza sin conexión' });
  await offline.context().setOffline(true);
  try {
    await offline.getByRole('button', { name: 'Abrir caja sin conexión' }).click();
    await scan(offline.getByLabel('Código de barras'), '2700123001257');
    await offline.getByRole('button', { name: 'Preparar cobro sin conexión' }).click();
    await offline.getByText('Consumidor final · Total: $ 1.500,00', { exact: true }).waitFor();
    await offline.getByRole('button', { name: 'Confirmar venta sin conexión' }).click();
    await offline.getByText('Venta confirmada sin conexión', { exact: true }).waitFor();
  } finally {
    await offline.context().setOffline(false);
  }
  await offline.getByRole('button', { name: 'Sincronizar mis pendientes' }).click();
  await offline.getByText('No tenés operaciones pendientes.', { exact: true }).waitFor();
  return { passed: true };
}
