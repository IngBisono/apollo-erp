import assert from 'node:assert/strict';

export async function checkSupportBrowser({ page, context, origin, users, fixture, enter, verified, logout, audit, screenshot, expect }) {
  await page.goto(`${origin}/access`);
  await enter(users['support-admin'], { recovery_code: users['support-admin'].recovery });
  await verified();
  await page.getByRole('button', { name: 'Administración', exact: false }).first().click();
  const admin = page.getByRole('region', { name: 'Administrar soporte temporal', exact: true });
  await expect(admin).toBeVisible();
  await expect(admin.getByRole('button', { name: 'Actualizar directorio de soporte' })).toBeEnabled();
  const writes = [];
  const observe = request => {
    if (['POST', 'PATCH'].includes(request.method()) && new URL(request.url()).pathname.startsWith('/api/apollo/v1/identity/support/')) writes.push(request);
  };
  page.on('request', observe);
  try {
    await admin.getByRole('button', { name: 'Conceder soporte a cuenta existente' }).click();
    await expect(admin.getByRole('heading', { name: 'Cambio de soporte temporal' })).toBeFocused();
    await admin.getByLabel('ID de cuenta existente').fill(String(users['support-hybrid'].id));
    await admin.getByLabel('Ticket de soporte', { exact: true }).fill('BROWSER-42');
    // The form clock is explicitly Dominican, regardless of the browser's local zone.
    const end = new Date(Date.now() + 3600000 - 4 * 3600000).toISOString().slice(0, 19);
    await admin.getByLabel('Fin obligatorio del soporte').fill(end);
    await admin.getByLabel('Motivo y constancia de aprobación personal').fill('Synthetic personally approved browser support');
    await admin.getByRole('button', { name: 'Revisar soporte antes de confirmar' }).click();
    await expect(admin.getByRole('heading', { name: 'Cambio de soporte temporal' })).toBeFocused();
    assert.equal(writes.length, 0, 'Preparation cannot send an access mutation');
    await audit();
    await screenshot('support-review', true, [admin.locator('dd')]);
    await page.route('**/api/apollo/v1/identity/support/memberships', async route => {
      if (route.request().method() !== 'POST') { await route.continue(); return; }
      const response = await route.fetch();
      assert.equal(response.status(), 200, 'Uncertainty control must execute the real grant first');
      await route.fulfill({ response, json: {} });
    }, { times: 1 });
    await admin.getByRole('button', { name: 'Confirmar cambio de soporte', exact: true }).click();
    await expect(admin.getByRole('alert')).toContainText('Resultado no verificado');
    await expect(admin.getByRole('alert')).toBeFocused();
    assert.equal(writes.length, 1, 'No automatic retry after an uncertain access mutation');
    const grant = writes[0].postDataJSON();
    await admin.getByRole('button', { name: 'Reintentar la misma operación de soporte' }).click();
    await expect(admin.getByText('Cambio de soporte confirmado por el servidor.')).toBeVisible();
    assert.equal(writes.length, 2);
    assert.deepEqual(writes[1].postDataJSON(), grant, 'Explicit retry keeps operation, revision and all approved data');
    await admin.getByRole('button', { name: 'Cerrar soporte confirmado' }).click();
    await expect(admin.getByRole('button', { name: 'Conceder soporte a cuenta existente' })).toBeFocused();
    await admin.getByRole('button', { name: 'Historial de soporte BROWSER-42' }).click();
    await expect(admin.getByRole('heading', { name: 'Historial del soporte seleccionado' })).toBeFocused();
    await expect(admin.getByText('Synthetic personally approved browser support', { exact: true })).toBeVisible();
    const response = await context.request.get(`${origin}/api/apollo/v1/identity/support/memberships/${grant.operation_id}/history`, {
      headers: { Accept: 'application/json', 'X-Apollo-Membership': users['support-admin'].membership },
    });
    assert.equal(response.status(), 200);
    assert.equal((await response.json()).data.length, 1, 'Replay appends no duplicate grant audit');
    await admin.getByRole('button', { name: 'Revisar soporte BROWSER-42' }).click();
    await admin.getByLabel('Concesión de soporte habilitada').uncheck();
    await admin.getByLabel('Motivo y constancia de aprobación personal').fill('Synthetic browser revocation');
    await admin.getByRole('button', { name: 'Revisar soporte antes de confirmar' }).click();
    const revoked = page.waitForResponse(response => response.request().method() === 'PATCH' && new URL(response.url()).pathname === `/api/apollo/v1/identity/support/memberships/${grant.operation_id}`);
    await admin.getByRole('button', { name: 'Confirmar cambio de soporte', exact: true }).click();
    assert.equal((await revoked).status(), 200, 'Actual revocation response must pass');
    await expect(admin.getByText('Cambio de soporte confirmado por el servidor.')).toBeVisible();
    assert.equal(writes.length, 3);
    await audit();
    await screenshot('support-revoked', true, [admin.locator('dd')]);
    for (const request of writes) assert.ok(request.headers()['x-csrf-token'], 'All support writes use CSRF');
  } finally { page.off('request', observe); }
  await logout();

  await page.goto(`${origin}/soporte`);
  const identity = page.waitForResponse(response => new URL(response.url()).pathname === '/api/apollo/v1/identity/support');
  await enter(users['support-enrolled'], { recovery_code: users['support-enrolled'].recovery });
  assert.equal((await identity).status(), 200, 'Technical entry point must use its published real contract');
  await verified();
  await expect(page.getByText('Verificadas por el servidor')).toBeVisible();
  await expect(page.getByRole('button', { name: /Invitar cuenta|Conceder soporte|Revisar soporte/ })).toHaveCount(0);
  const privileged = await context.request.get(`${origin}/api/apollo/v1/identity/support/memberships`, {
    headers: { Accept: 'application/json', 'X-Apollo-Membership': users['support-enrolled'].membership },
  });
  assert.equal(privileged.status(), 403, 'Read-only UI must agree with server denial');
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme });
    for (const width of [320, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await audit();
      await screenshot(`support-access-${colorScheme}-${width}`, true, [page.locator('dd')]);
    }
  }
  const refresh = page.getByRole('button', { name: 'Actualizar acceso técnico' });
  await refresh.focus(); await expect(refresh).toBeFocused();
  fixture('support-expire', users['support-enrolled'].id);
  const expired = page.waitForResponse(response => new URL(response.url()).pathname === '/api/apollo/v1/identity/support');
  await page.keyboard.press('Enter');
  assert.equal((await expired).status(), 401, 'Expired access is denied by the real session middleware');
  await expect(page.getByLabel('Correo electrónico', { exact: true })).toBeFocused();
  await expect(page.getByText('Verificadas por el servidor')).toHaveCount(0);
  await audit(); await screenshot('support-expired');
  console.log('Apollo temporary support browser verified');
}
