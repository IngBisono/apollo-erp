import assert from 'node:assert/strict';

export async function checkMfaBrowser({ page, context, origin, users, password, fixture, audit, screenshot, enter, verified, logout, secrets, expect }) {
  const confirms = [];
  const observe = request => { if (request.method() === 'POST' && request.url().endsWith('/session/mfa/confirm')) confirms.push(request); };
  page.on('request', observe);
  async function begin(user) {
    await page.getByRole('button', { name: 'Configurar MFA', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Configurar MFA', exact: true })).toBeVisible();
    await expect(page.getByLabel('Contraseña', { exact: true })).toBeVisible();
    await audit(); await screenshot('mfa-enrollment-credentials');
    await page.getByLabel('Correo electrónico').fill(user.email);
    await page.getByLabel('Contraseña', { exact: true }).fill(password);
    const response = page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/session/mfa/enroll'));
    await page.getByRole('button', { name: 'Iniciar configuración MFA', exact: true }).click();
    const pending = await response; assert.equal(pending.status(), 200);
    const { data } = await pending.json(); secrets.push(data.secret);
    await expect(page.getByLabel('Código MFA de configuración')).toBeVisible();
    await expect(page.getByText(data.secret, { exact: true })).toBeVisible();
    const options = { headers: { Accept: 'application/json' } };
    assert.equal((await (await context.request.get(`${origin}/api/apollo/v1/session`, options)).json()).data.authenticated, false);
    assert.equal((await context.request.get(`${origin}/api/apollo/v1/identity`, options)).status(), 401);
    return data.secret;
  }
  async function send(code) {
    await page.getByLabel('Código MFA de configuración').fill(code);
    await page.getByRole('button', { name: 'Confirmar configuración MFA', exact: true }).click();
  }
  try {
    fixture('database-timezone');
    const secret = await begin(users.unenrolled);
    for (const width of [320, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 }); await audit();
      await screenshot(`mfa-challenge-${width}`, false, [page.locator('code')]);
    }
    const current = fixture('enrollment-code', users.unenrolled.id, { secret }); secrets.push(current);
    const [rejected] = await Promise.all([
      page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/session/mfa/confirm')),
      send(current === '000000' ? '111111' : '000000'),
    ]);
    assert.equal(rejected.status(), 422, 'Invalid MFA enrollment code must be rejected by the server');
    await expect(page.getByRole('alert')).toContainText('código no es válido');
    await expect(page.getByRole('alert')).toBeFocused();
    await expect(page.getByLabel('Código MFA de configuración')).toHaveValue('');
    const response = page.waitForResponse(response => response.url().endsWith('/session/mfa/confirm') && response.status() === 200);
    const fresh = fixture('enrollment-code', users.unenrolled.id, { secret }); secrets.push(fresh);
    await send(fresh);
    const { data } = await (await response).json(); secrets.push(...data.recovery_codes);
    await expect(page.getByRole('list', { name: 'Códigos de recuperación MFA' })).toBeVisible();
    await expect(page.getByText(secret, { exact: true })).toHaveCount(0);
    assert.equal(data.recovery_codes.length, 8); assert.equal(new Set(data.recovery_codes).size, 8);
    for (const code of data.recovery_codes) await expect(page.getByText(code, { exact: true })).toBeVisible();
    fixture('enrollment-storage', users.unenrolled.id);
    await expect(page.getByRole('button', { name: 'Continuar al acceso', exact: true })).toBeDisabled();
    for (const width of [320, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 }); await audit();
      await screenshot(`mfa-recovery-${width}`, false, [page.locator('code')]);
    }
    await page.getByLabel('He guardado los códigos de recuperación').focus();
    await page.keyboard.press('Space'); await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Continuar al acceso', exact: true })).toBeFocused();
    await page.keyboard.press('Enter'); await verified();
    await logout(); await enter(users.unenrolled, { recovery_code: data.recovery_codes[0] }); await verified(); await logout();
    await enter(users.unenrolled, { recovery_code: data.recovery_codes[0] });
    await expect(page.getByRole('alert')).toContainText('código de verificación válido');

    fixture('clear-limits');
    const lostSecret = await begin(users['enroll-cancel']);
    await page.route('**/api/apollo/v1/session/mfa/confirm', async route => {
      const result = await route.fetch(); assert.equal(result.status(), 200);
      secrets.push(...(await result.json()).data.recovery_codes);
      await route.fulfill({ response: result, json: { data: {} } });
    }, { times: 1 });
    const before = confirms.length;
    const lostCode = fixture('enrollment-code', users['enroll-cancel'].id, { secret: lostSecret }); secrets.push(lostCode);
    await send(lostCode);
    await expect(page.getByRole('alert')).toContainText('Resultado no verificado');
    await expect(page.getByText(lostSecret, { exact: true })).toHaveCount(0);
    await expect(page.getByRole('list')).toHaveCount(0);
    assert.equal(confirms.length, before + 1);
    await audit(); await screenshot('mfa-uncertain', false);
    await page.getByRole('button', { name: 'Verificar sesión MFA', exact: true }).click();
    await expect(page.getByText(/servidor confirmó una sesión activa/)).toBeVisible();
    assert.equal(confirms.length, before + 1, 'Session reconciliation cannot repeat confirmation');
    fixture('enrollment-storage', users['enroll-cancel'].id);
    await page.getByRole('button', { name: 'Continuar al acceso', exact: true }).click(); await verified(); await logout();
    console.log('Apollo MFA browser activation, one-time recovery and uncertain confirmation verified');
  } finally { page.off('request', observe); }
}
