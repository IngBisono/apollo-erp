import assert from 'node:assert/strict';
import { recoveryLink } from './smtp-sink.mjs';

export async function checkPasswordBrowser({ page, context, origin, users, password, fixture, mail, audit, screenshot, enter, verified, logout, secrets, expect }) {
  const state = user => JSON.parse(fixture('password-state', user.id));
  const writes = [];
  const observe = request => {
    if (request.method() === 'POST' && request.url().includes('/session/password/')) writes.push(request);
    assert.ok(!secrets.some(secret => request.url().includes(secret)), 'No recovery credentials in HTTP URL');
  };
  page.on('request', observe);
  const newPassword = password.slice(0, 48) + '-browser'; secrets.push(newPassword);
  async function requestLink(user) {
    await page.goto(`${origin}/access`);
    await page.getByRole('button', { name: 'Recuperar contraseña', exact: true }).click();
    await audit(); await screenshot('password-request-form');
    await page.getByLabel('Correo electrónico de acceso').fill(user.email);
    const pending = page.waitForResponse(response => response.url().endsWith('/session/password/request'));
    await page.getByRole('button', { name: 'Solicitar enlace', exact: true }).click();
    const response = await pending; assert.equal(response.status(), 202);
    assert.deepEqual(await response.json(), { data: { status: 'reset_link_requested' } });
    await expect(page.getByRole('status')).toContainText('no confirma si la cuenta existe');
    fixture('password-storage', user.id); await mail.drain();
    const message = mail.messages.findLast(item => item.recipient === user.email);
    assert.ok(message, 'Real queue worker delivers owned synthetic reset mail');
    const link = recoveryLink(message, origin); secrets.push(link.token);
    return link;
  }
  async function openLink(link) {
    await page.goto(`${origin}/recuperar-acceso#${new URLSearchParams(link)}`);
    await expect(page.getByLabel('Nueva contraseña', { exact: true })).toBeVisible();
    assert.equal(page.url(), `${origin}/recuperar-acceso`, 'Fragment removed before form render');
    assert.equal(await page.evaluate(() => history.state), null, 'No secrets retained in history state');
  }
  async function reset(link) {
    await openLink(link);
    await page.getByLabel('Nueva contraseña', { exact: true }).fill(newPassword);
    await page.getByLabel('Confirmar nueva contraseña', { exact: true }).fill(newPassword);
    await page.getByRole('button', { name: 'Cambiar contraseña', exact: true }).click();
  }
  async function rejectInvalidLink(link, user) {
    const before = state(user);
    const count = writes.filter(request => new URL(request.url()).pathname === '/api/apollo/v1/session/password/reset').length;
    const pending = page.waitForResponse(response => response.request().method() === 'POST'
      && new URL(response.url()).pathname === '/api/apollo/v1/session/password/reset');
    await reset(link);
    const response = await pending;
    assert.equal(response.status(), 422, 'An invalid token must not be mistaken for a CSRF or transport failure');
    assert.equal((await response.json()).error.code, 'reset_invalid');
    await expect(page.getByRole('alert')).toContainText('enlace venció');
    assert.equal(writes.filter(request => new URL(request.url()).pathname === '/api/apollo/v1/session/password/reset').length, count + 1);
    assert.ok(JSON.stringify(state(user)) === JSON.stringify(before), 'Rejected reset leaves password, MFA, memberships and audit state unchanged');
  }
  try {
    fixture('clear-limits'); fixture('password-transport');
    await page.getByRole('button', { name: 'Recuperar contraseña', exact: true }).click();
    await page.getByLabel('Correo electrónico de acceso').fill('unknown@example.invalid');
    await page.getByRole('button', { name: 'Solicitar enlace', exact: true }).click();
    await expect(page.getByRole('status')).toContainText('no confirma si la cuenta existe');
    await audit(); await screenshot('password-request-generic');

    const user = users['reset-finance'];
    const oldSession = await context.browser().newContext();
    try {
      const bootstrap = await oldSession.request.get(`${origin}/api/apollo/v1/session`, { headers: { Accept: 'application/json' } });
      const csrf = (await bootstrap.json()).data.csrf_token;
      const code = fixture('code', user.id); secrets.push(code);
      const login = await oldSession.request.post(`${origin}/api/apollo/v1/session/login`, {
        headers: { Accept: 'application/json', 'X-CSRF-TOKEN': csrf, Origin: origin }, data: { email: user.email, password, code },
      });
      assert.equal(login.status(), 200, 'Old-session revocation positive control must authenticate');
      const link = await requestLink(user); const before = state(user);
      await openLink(link);
      for (const width of [320, 768, 1024, 1440]) {
        await page.setViewportSize({ width, height: 900 }); await audit(); await screenshot(`password-reset-${width}`);
      }
      await page.getByLabel('Nueva contraseña', { exact: true }).focus();
      await page.keyboard.press('Tab'); await expect(page.getByLabel('Confirmar nueva contraseña', { exact: true })).toBeFocused();
      await page.keyboard.press('Tab'); await expect(page.getByRole('button', { name: 'Cambiar contraseña', exact: true })).toBeFocused();
      await page.getByLabel('Nueva contraseña', { exact: true }).fill(newPassword);
      await page.getByLabel('Confirmar nueva contraseña', { exact: true }).fill(newPassword);
      await page.getByRole('button', { name: 'Cambiar contraseña', exact: true }).click();
      await expect(page.getByRole('status')).toContainText('La contraseña fue cambiada');
      await expect(page.getByLabel('Nueva contraseña', { exact: true })).toHaveCount(0);
      await audit(); await screenshot('password-reset-completed');
      const after = state(user);
      assert.notEqual(after.password, before.password); assert.equal(after.mfa, before.mfa); assert.equal(after.memberships, before.memberships);
      assert.equal(after.events, 1); assert.equal(after.token, false);
      assert.equal((await oldSession.request.get(`${origin}/api/apollo/v1/identity`, { headers: { Accept: 'application/json' } })).status(), 401);
      assert.equal((await (await context.request.get(`${origin}/api/apollo/v1/session`, { headers: { Accept: 'application/json' } })).json()).data.authenticated, false);
      await page.getByRole('button', { name: 'Volver al acceso', exact: true }).click();
      await enter(user, {}, newPassword); await expect(page.getByRole('alert')).toContainText('código de verificación válido');
      await enter(user, { recovery_code: user.recovery }, newPassword); await verified(); await logout();
      await rejectInvalidLink(link, user);
      assert.equal(state(user).events, 1, 'Replayed token cannot change password twice');
    } finally { await oldSession.close(); }
    fixture('clear-limits');
    const uncertainUser = users['reset-success']; const uncertainLink = await requestLink(uncertainUser);
    await page.route('**/api/apollo/v1/session/password/reset', async route => {
      const response = await route.fetch(); assert.equal(response.status(), 200, 'Uncertain outcome control must first commit actual reset');
      await route.fulfill({ response, json: {} });
    }, { times: 1 });
    const count = writes.filter(request => request.url().endsWith('/reset')).length;
    await reset(uncertainLink); await expect(page.getByRole('alert')).toContainText('No repitas el cambio');
    await expect(page.getByRole('button', { name: 'Cambiar contraseña', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Verificar sesión de recuperación' })).toHaveCount(0);
    assert.equal(writes.filter(request => request.url().endsWith('/reset')).length, count + 1);
    assert.equal(state(uncertainUser).events, 1);
    await audit(); await screenshot('password-reset-uncertain');
    await page.getByRole('button', { name: 'Volver al acceso', exact: true }).click();
    await enter(uncertainUser, {}, newPassword); await verified(); await logout();
    fixture('clear-limits');
    const expiredUser = users['reset-expire']; const expiredLink = await requestLink(expiredUser);
    const beforeExpired = state(expiredUser); fixture('password-token-expire', expiredUser.id);
    await rejectInvalidLink(expiredLink, expiredUser);
    assert.equal(state(expiredUser).password, beforeExpired.password); assert.equal(state(expiredUser).events, 0);
    await page.getByRole('button', { name: 'Volver al acceso', exact: true }).click();
    for (const request of writes) assert.ok(request.headers()['x-csrf-token'], 'Recovery writes require current CSRF');
    console.log('Apollo password browser mail, reset, MFA, revocation and uncertain outcome verified');
  } finally { page.off('request', observe); }
}
