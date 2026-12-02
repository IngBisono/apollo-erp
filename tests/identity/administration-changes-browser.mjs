import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export async function checkAdministrationChanges({ page, context, origin, headers, actor, audit, screenshot, expect }) {
  const writes = [];
  const observe = request => {
    if (['POST', 'PATCH'].includes(request.method()) && request.url().includes('/api/apollo/v1/identity/'))
      writes.push(request);
  };
  page.on('request', observe);
  const email = `${randomUUID()}@example.invalid`;
  async function review() {
    await page.getByLabel('Motivo del cambio').fill('Aprobación gerencial personal, prueba sintética');
    await page.getByRole('button', { name: 'Revisar antes de confirmar', exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Cambio de acceso', exact: true })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Confirmar cambio de acceso', exact: true })).toBeFocused();
  }
  async function confirmed(action, path) {
    const pending = page.waitForResponse(response => new URL(response.url()).pathname === path && ['POST', 'PATCH'].includes(response.request().method()));
    await action();
    const response = await pending;
    assert.equal(response.status(), 200);
    const snapshot = (await response.json()).data;
    await expect(page.getByText('Cambio confirmado por el servidor. Consulta actualizada.', { exact: true })).toBeVisible();
    await expect(page.getByText('Cargando consulta administrativa…')).toHaveCount(0);
    await audit();
    return snapshot;
  }
  async function findButton(name) {
    await page.getByRole('button', { name: 'Directorio', exact: true }).click();
    await expect(page.getByText('Cargando consulta administrativa…')).toHaveCount(0);
    const button = page.getByRole('button', { name });
    for (let count = 0; count < 5 && await button.count() === 0; count++) {
      await expect(page.getByRole('button', { name: 'Página siguiente', exact: true })).toBeEnabled();
      await page.getByRole('button', { name: 'Página siguiente', exact: true }).click();
      await expect(page.getByText('Cargando consulta administrativa…')).toHaveCount(0);
    }
    await expect(button).toHaveCount(1);
    return button;
  }
  async function checkEditorFocus(button, state) {
    await button.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Cambio de acceso', exact: true })).toBeFocused();
    await audit(); await screenshot(state, false);
    await page.getByRole('button', { name: 'Cancelar edición', exact: true }).click();
    await expect(button).toBeFocused();
    assert.equal(writes.length, 0, 'Opening and cancelling cannot mutate the backend');
  }
  try {
    await checkEditorFocus(page.getByRole('button', { name: 'Invitar nueva cuenta', exact: true }), 'administration-invite-empty');
    await checkEditorFocus(await findButton(new RegExp(`^Revisar o revocar acceso de .*membresía ${actor.membership}$`)), 'administration-edit-empty');
    await checkEditorFocus(page.getByRole('button', { name: /^Agregar otro perfil a/ }).first(), 'administration-profile-empty');
    await page.getByRole('button', { name: 'Invitar nueva cuenta', exact: true }).click();
    await page.getByLabel('Nombre de la cuenta', { exact: true }).fill('Invitación sintética por navegador');
    await page.getByLabel('Correo de invitación', { exact: true }).fill(email);
    for (const width of [320, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 }); await audit();
      await page.getByRole('region', { name: 'Cambio de acceso', exact: true }).scrollIntoViewIfNeeded();
      await screenshot(`administration-invite-${width}`, false);
    }
    await review(); assert.equal(writes.length, 0, 'Review cannot mutate the backend');
    await audit(); await screenshot('administration-review', false);
    // Execute the real mutation, then corrupt only its response. Retry must reuse
    // the same backend-audited operation, not create a second account or grant.
    await page.route('**/api/apollo/v1/identity/users/invite', async route => {
      const response = await route.fetch(); assert.equal(response.status(), 200);
      await route.fulfill({ response, json: { data: {} } });
    }, { times: 1 });
    // Wait for the observed response before asserting its UI classification.
    // The mutation client allows 15s; an immediate 5s UI assertion races HTTP.
    const corruptedResponse = page.waitForResponse(response => response.request().method() === 'POST' &&
      new URL(response.url()).pathname === '/api/apollo/v1/identity/users/invite', { timeout: 15000 });
    await expect(page.getByRole('button', { name: 'Confirmar cambio de acceso', exact: true })).toBeFocused();
    await page.keyboard.press('Enter');
    const corrupted = await corruptedResponse;
    assert.equal(corrupted.status(), 200, 'Keyboard confirmation must dispatch the real invitation');
    assert.deepEqual(await corrupted.json(), { data: {} }, 'Protocol control must actually reach the browser');
    assert.equal(writes.length, 1, 'Exactly one invitation precedes uncertainty');
    await expect(page.getByRole('alert')).toContainText('Resultado no verificado');
    assert.equal(writes.length, 1);
    const first = writes[0].postDataJSON();
    await audit(); await screenshot('administration-invite-uncertain', false);
    const invited = await confirmed(() => page.getByRole('button', { name: 'Reintentar la misma operación', exact: true }).click(), '/api/apollo/v1/identity/users/invite');
    assert.equal(writes.length, 2); assert.deepEqual(writes[1].postDataJSON(), first);
    assert.equal(invited.id, first.operation_id); assert.equal(invited.revision, 1);
    const history = await context.request.get(`${origin}/api/apollo/v1/identity/memberships/${invited.id}/history`, { headers });
    assert.equal(history.status(), 200);
    const events = (await history.json()).data;
    assert.equal(events.length, 1); assert.equal(events[0].operation_id, first.operation_id);
    await page.getByRole('button', { name: 'Cerrar cambio confirmado', exact: true }).click();

    await (await findButton(new RegExp(`^Revisar o revocar acceso de .*membresía ${invited.id}$`))).click();
    await page.getByLabel('Concesión habilitada').uncheck(); await review();
    const revised = await confirmed(() => page.keyboard.press('Enter'), `/api/apollo/v1/identity/memberships/${invited.id}`);
    assert.equal(revised.user_id, invited.user_id); assert.equal(revised.active, false); assert.equal(revised.revision, 2);
    assert.equal(writes.at(-1).postDataJSON().expected_revision, 1);
    await screenshot('administration-revoked-concession', false);
    await page.getByRole('button', { name: 'Cerrar cambio confirmado', exact: true }).click();

    await (await findButton(`Agregar otro perfil a ${email}`)).click();
    await page.getByLabel('Perfil de trabajo').selectOption('operations'); await review();
    const added = await confirmed(() => page.keyboard.press('Enter'), '/api/apollo/v1/identity/memberships');
    assert.equal(added.user_id, invited.user_id); assert.equal(added.profile, 'operations');
    assert.equal(added.revision, 1); assert.equal(added.active, true);
    assert.equal(writes.at(-1).postDataJSON().expected_revision, 0);
    await screenshot('administration-add-concession', false);
    await page.getByRole('button', { name: 'Cerrar cambio confirmado', exact: true }).click();
    // A self-target command is genuinely denied; the administrator stays authorized.
    await (await findButton(new RegExp(`^Revisar o revocar acceso de .*membresía ${actor.membership}$`))).click();
    await page.getByLabel('Concesión habilitada').uncheck(); await review();
    const denied = page.waitForResponse(response => response.request().method() === 'PATCH' &&
      new URL(response.url()).pathname === `/api/apollo/v1/identity/memberships/${actor.membership}`);
    const beforeDenied = writes.length;
    await page.keyboard.press('Enter');
    assert.equal((await denied).status(), 403);
    await expect(page.getByRole('alert')).toContainText('Cambio rechazado');
    await expect(page.getByRole('alert')).toBeFocused();
    await expect(page.getByRole('navigation', { name: 'Áreas autorizadas' })).toBeVisible();
    assert.equal(writes.length, beforeDenied + 1, 'Command revalidation cannot repeat a rejected write');
    await expect(page.getByRole('button', { name: 'Reintentar la misma operación', exact: true })).toHaveCount(0);
    const stillAuthorized = await context.request.get(`${origin}/api/apollo/v1/identity/memberships?page=1`, { headers });
    assert.equal(stillAuthorized.status(), 200);
    await audit(); await screenshot('administration-command-denied', false);
    await page.getByRole('button', { name: 'Cerrar sin otro intento' }).click();
    assert.ok(writes.every(request => request.headers()['x-csrf-token'] && request.headers()['x-apollo-membership'] === headers['X-Apollo-Membership']));
    console.log('Apollo administrative invitation, review, revocation and idempotent retry browser verified');
  } finally { page.off('request', observe); }
}
