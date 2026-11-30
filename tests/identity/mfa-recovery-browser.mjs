import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export async function checkMfaRecoveryBrowser({ page, context, origin, users, password, fixture, audit, screenshot, enter, verified, logout, secrets, expect }) {
  const approver = users['mfa-admin-enrollment-approver'];
  const starts = []; const confirms = [];
  const observe = request => {
    if (request.method() !== 'POST') return;
    if (request.url().endsWith('/session/mfa/recovery/start')) starts.push(request);
    if (request.url().endsWith('/session/mfa/recovery/confirm')) confirms.push(request);
  };
  page.on('request', observe);
  async function authorize(user) {
    fixture('clear-limits');
    const code = fixture('code', approver.id); secrets.push(code);
    await enter(approver, { code }); await verified();
    const session = (await (await context.request.get(`${origin}/api/apollo/v1/session`)).json()).data;
    const response = await context.request.post(`${origin}/api/apollo/v1/identity/mfa-recovery/authorizations`, {
      headers: { Accept: 'application/json', Origin: origin, 'X-CSRF-TOKEN': session.csrf_token, 'X-Apollo-Membership': approver.membership },
      data: { operation_id: randomUUID(), user_id: user.id, expected_revision: 0,
        reason: 'Synthetic personally verified identity', evidence_reference: 'SYNTHETIC-BROWSER' },
    });
    assert.equal(response.status(), 200, 'Real MFA approver must authorize the synthetic target');
    const receipt = (await response.json()).data; secrets.push(receipt.authorization_token);
    fixture('mfa-recovery-pending', user.id);
    await logout();
    return receipt.authorization_token;
  }
  async function begin(user, token) {
    await page.getByRole('button', { name: 'Recuperar acceso MFA', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Recuperar acceso MFA', exact: true })).toBeVisible();
    await expect(page.getByLabel('Autorización personal')).toBeVisible();
    await page.getByLabel('Correo electrónico').fill(user.email);
    await page.getByLabel('Contraseña', { exact: true }).fill(password);
    await page.getByLabel('Autorización personal').fill(token);
    for (const width of [320, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 }); await audit();
      await screenshot(`mfa-personal-credentials-${width}`, false, [page.locator('input[type=password]')]);
    }
    const response = page.waitForResponse(response => response.url().endsWith('/session/mfa/recovery/start'));
    await page.getByRole('button', { name: 'Iniciar recuperación MFA', exact: true }).click();
    const result = await response; assert.equal(result.status(), 200);
    const { data } = await result.json(); secrets.push(data.secret);
    await expect(page.getByLabel('Código MFA de configuración')).toBeVisible();
    await expect(page.getByLabel('Autorización personal')).toHaveCount(0);
    assert.equal((await (await context.request.get(`${origin}/api/apollo/v1/session`)).json()).data.authenticated, false);
    return data.secret;
  }
  async function send(code) {
    await page.getByLabel('Código MFA de configuración').fill(code);
    await page.getByRole('button', { name: 'Confirmar configuración MFA', exact: true }).click();
  }
  async function rejectedRecovery(user, code) {
    const [response] = await Promise.all([
      page.waitForResponse(response => response.request().method() === 'POST' &&
        new URL(response.url()).pathname === '/api/apollo/v1/session/login', { timeout: 15000 }),
      enter(user, { recovery_code: code }),
    ]);
    assert.equal(response.status(), 422, 'A revoked or reused recovery code must actually be denied');
    assert.equal((await response.json()).error.code, 'mfa_required');
    await expect(page.getByRole('alert')).toContainText('código de verificación válido');
  }
  try {
    const target = users['mfa-admin-enrollment-target'];
    const before = JSON.parse(fixture('mfa-admin-state', target.id));
    const token = await authorize(target);
    const secret = await begin(target, token);
    for (const width of [320, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 }); await audit();
      await screenshot(`mfa-personal-challenge-${width}`, false, [page.locator('code')]);
    }
    const current = fixture('mfa-recovery-code', target.id, { secret }); secrets.push(current);
    await send(current === '000000' ? '111111' : '000000');
    await expect(page.getByRole('alert')).toContainText('código no es válido');
    await expect(page.getByRole('alert')).toBeFocused();
    await expect(page.getByLabel('Código MFA de configuración')).toHaveValue('');
    // Observe denials too; a success-only response predicate hides a real
    // server rejection behind an unrelated browser timeout.
    const response = page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/session/mfa/recovery/confirm'));
    const fresh = fixture('mfa-recovery-code', target.id, { secret }); secrets.push(fresh);
    await send(fresh);
    const result = await response;
    if (result.status() !== 200) {
      const body = await result.json();
      const code = ['invalid_code', 'enrollment_invalid', 'csrf_mismatch', 'too_many_attempts'].includes(body?.error?.code)
        ? body.error.code : 'unexpected_response';
      assert.fail(`Personal MFA confirmation rejected: status=${result.status()}, code=${code}`);
    }
    const { data } = await result.json(); secrets.push(...data.recovery_codes);
    await expect(page.getByRole('list', { name: 'Códigos de recuperación MFA' })).toBeVisible();
    assert.equal(data.recovery_codes.length, 8); assert.equal(new Set(data.recovery_codes).size, 8);
    fixture('mfa-recovery-storage', target.id, { secret, codes: data.recovery_codes });
    const after = JSON.parse(fixture('mfa-admin-state', target.id));
    assert.equal(after.pending, false); assert.equal(after.password, before.password);
    assert.deepEqual(after.memberships, before.memberships);
    for (const width of [320, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 }); await audit();
      await screenshot(`mfa-personal-codes-${width}`, false, [page.locator('code')]);
    }
    await page.getByLabel('He guardado los códigos de recuperación').focus();
    await page.keyboard.press('Space'); await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Continuar al acceso', exact: true })).toBeFocused();
    await page.keyboard.press('Enter'); await verified(); await logout();
    await rejectedRecovery(target, target.recovery);
    await enter(target, { recovery_code: data.recovery_codes[0] }); await verified(); await logout();
    await rejectedRecovery(target, data.recovery_codes[0]);
    assert.equal(starts.length, 1); assert.equal(confirms.length, 2);
    assert.deepEqual(starts[0].postDataJSON(), { email: target.email, password, authorization_token: token });
    for (const request of confirms) assert.deepEqual(Object.keys(request.postDataJSON()), ['code']);

    const lost = users['mfa-admin-enrollment-cancel'];
    const lostToken = await authorize(lost); const lostSecret = await begin(lost, lostToken);
    await page.route('**/api/apollo/v1/session/mfa/recovery/confirm', async route => {
      const result = await route.fetch(); assert.equal(result.status(), 200);
      secrets.push(...(await result.json()).data.recovery_codes);
      await route.fulfill({ response: result, json: { data: {} } });
    }, { times: 1 });
    const count = confirms.length;
    const lostCode = fixture('mfa-recovery-code', lost.id, { secret: lostSecret }); secrets.push(lostCode);
    await send(lostCode);
    await expect(page.getByRole('alert')).toContainText('Resultado no verificado');
    await expect(page.getByText(lostSecret, { exact: true })).toHaveCount(0);
    await expect(page.getByRole('list')).toHaveCount(0);
    await audit(); await screenshot('mfa-personal-uncertain', false);
    await page.getByRole('button', { name: 'Verificar sesión MFA', exact: true }).click();
    await expect(page.getByText(/servidor confirmó una sesión activa/)).toBeVisible();
    assert.equal(confirms.length, count + 1, 'Session recheck must not repeat recovery');
    await page.getByRole('button', { name: 'Continuar al acceso', exact: true }).click(); await verified(); await logout();
    console.log('Apollo personally authorized MFA browser recovery verified');
  } finally { page.off('request', observe); }
}
