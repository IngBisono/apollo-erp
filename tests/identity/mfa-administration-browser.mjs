import assert from 'node:assert/strict';

export async function checkMfaAdministrationBrowser({
  page,
  context,
  origin,
  users,
  password,
  fixture,
  audit,
  screenshot,
  enter,
  verified,
  logout,
  secrets,
  expect,
}) {
  const approver = users['mfa-admin-approver'];
  const endpoint = '/api/apollo/v1/identity/mfa-recovery/authorizations';
  const commands = [];
  const observe = (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === endpoint)
      commands.push(request.postDataJSON());
  };
  const snapshot = (user) => JSON.parse(fixture('mfa-admin-state', user.id));
  const shot = (name) => screenshot(name, false, [page.locator('code')]);
  async function widths(name) {
    for (const width of [320, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await audit();
      await shot(`${name}-${width}`);
    }
  }
  async function open(user) {
    await page.getByRole('button', { name: 'Directorio', exact: true }).click();
    await expect(page.getByText('Cargando consulta administrativa…')).toHaveCount(0);
    const row = page
      .locator('.administrative-records > li')
      .filter({ has: page.getByText(user.email, { exact: false }) });
    for (let number = 1; number <= 20; number++) {
      if (await row.count()) break;
      await expect(page.getByRole('button', { name: 'Página siguiente', exact: true })).toBeEnabled();
      await page.getByRole('button', { name: 'Página siguiente', exact: true }).click();
      await expect(
        page.getByRole('heading', { name: `Directorio de membresías · Página ${number + 1}` }),
      ).toBeVisible();
      await expect(page.getByText('Cargando consulta administrativa…')).toHaveCount(0);
    }
    const trigger = row.getByRole('button', { name: /^Autorizar recuperación MFA de/ }).first();
    await expect(trigger).toBeVisible();
    const pending = page.waitForResponse(
      (response) => new URL(response.url()).pathname === `/api/apollo/v1/identity/users/${user.id}/mfa-recovery`,
    );
    await trigger.focus();
    await page.keyboard.press('Enter');
    const response = await pending;
    assert.equal(response.status(), 200, 'Real private recovery state required');
    await expect(page.getByLabel('Motivo de la recuperación MFA')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Autorizar recuperación MFA', exact: true })).toBeFocused();
    await expect(page.getByRole('button', { name: 'Invitar nueva cuenta' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Agregar otro perfil a/ })).toHaveCount(0);
    return { trigger, state: (await response.json()).data };
  }
  async function review() {
    await expect(page.getByRole('button', { name: 'Revisar autorización MFA' })).toBeDisabled();
    await page
      .getByLabel('Motivo de la recuperación MFA')
      .fill('Synthetic personally verified identity\nIn-person evidence recorded');
    await page.getByLabel('Referencia de la constancia', { exact: true }).fill('SYNTHETIC-MFA-BROWSER');
    await page.getByLabel(/Verifiqué personalmente la identidad fuera del ERP/).focus();
    await page.keyboard.press('Space');
    await page.getByRole('button', { name: 'Revisar autorización MFA' }).click();
    await expect(page.getByRole('button', { name: 'Confirmar autorización MFA' })).toBeVisible();
    await expect(page.getByLabel('Motivo de la recuperación MFA')).toHaveCount(0);
  }
  async function commit() {
    const pending = page.waitForResponse(
      (response) => response.request().method() === 'POST' && new URL(response.url()).pathname === endpoint,
    );
    await page.getByRole('button', { name: 'Confirmar autorización MFA' }).focus();
    await page.keyboard.press('Enter');
    const response = await pending;
    const body = await response.json();
    if (typeof body?.data?.authorization_token === 'string') secrets.push(body.data.authorization_token);
    assert.equal(response.status(), 200, 'Administrative UI must commit a real authorization');
    return body.data;
  }
  function unchangedCredentials(before, after) {
    assert.equal(after.password, before.password, 'Recovery authorization preserves password');
    assert.equal(after.memberships, before.memberships, 'Recovery authorization preserves permissions');
    assert.equal(after.revision, before.revision + 1);
    assert.equal(after.grants, before.grants + 1);
    assert.equal(after.pending, true);
    assert.equal(after.secret, false);
    assert.equal(after.codes, false);
    assert.equal(after.sessions, 0);
  }
  async function targetSession(user) {
    const browser = context.browser();
    assert.ok(browser, 'Owned browser required');
    const isolated = await browser.newContext();
    try {
      const session = await isolated.request.get(`${origin}/api/apollo/v1/session`);
      const code = fixture('code', user.id);
      secrets.push(code);
      const response = await isolated.request.post(`${origin}/api/apollo/v1/session/login`, {
        headers: { Accept: 'application/json', Origin: origin, 'X-CSRF-TOKEN': (await session.json()).data.csrf_token },
        data: { email: user.email, password, code },
      });
      assert.equal(response.status(), 200, 'Target has a real prior session to revoke');
      return isolated;
    } catch (error) {
      await isolated.close();
      throw error;
    }
  }
  page.on('request', observe);
  let priorSession;
  try {
    fixture('clear-limits');
    const code = fixture('code', approver.id);
    secrets.push(code);
    await enter(approver, { code });
    await verified();
    await page.getByRole('button', { name: 'Administración', exact: true }).click();
    await expect(page.getByText('Cargando consulta administrativa…')).toHaveCount(0);
    const target = users['mfa-admin-target'];
    priorSession = await targetSession(target);
    const before = snapshot(target);
    assert.ok(
      before.secret && before.codes && before.sessions > 0,
      'Seeded real factors/session are a positive control',
    );
    const opened = await open(target);
    assert.equal(opened.state.revision, before.revision);
    assert.deepEqual(snapshot(target), before, 'GET never revokes or writes');
    await widths('mfa-administration-constance');
    await review();
    assert.equal(commands.length, 0, 'Review is not authorization');
    await widths('mfa-administration-review');
    await page.clock.install();
    const receipt = await commit();
    assert.match(receipt.authorization_token, /^[a-f0-9]{64}$/);
    assert.equal(receipt.replayed, false);
    await expect(page.getByText(receipt.authorization_token, { exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Autorizar recuperación MFA', exact: true }).getByRole('status')).toBeFocused();
    const command = commands[0];
    assert.equal(command.user_id, target.id);
    assert.equal(command.expected_revision, before.revision);
    assert.deepEqual(Object.keys(command).sort(), [
      'evidence_reference',
      'expected_revision',
      'operation_id',
      'reason',
      'user_id',
    ]);
    fixture('mfa-admin-grant', target.id, {
      ...command,
      actor: approver.id,
      membership: approver.membership,
      token: receipt.authorization_token,
    });
    const after = snapshot(target);
    unchangedCredentials(before, after);
    assert.equal(
      (await priorSession.request.get(`${origin}/api/apollo/v1/identity`)).status(),
      401,
      'Prior session is revoked',
    );
    await priorSession.close();
    priorSession = null;
    await widths('mfa-administration-receipt');
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
    const visibleCode = page.locator('code');
    const wake = await page.evaluateHandle(() => {
      const listeners = new AbortController();
      const events = [];
      for (const type of ['focus', 'pageshow', 'visibilitychange']) {
        const surface = type === 'visibilitychange' ? document : window;
        surface.addEventListener(type, () => events.push(type), { signal: listeners.signal });
      }
      return {
        read: () => ({ wall: Date.now(), monotonic: performance.now(), events }),
        dispose: () => listeners.abort(),
      };
    });
    try {
      const beforeWake = await wake.evaluate((probe) => probe.read());
      await page.clock.setSystemTime(beforeWake.wall + 600001);
      const afterWake = await wake.evaluate((probe) => probe.read());
      assert.equal(afterWake.wall - beforeWake.wall, 600001);
      assert.equal(afterWake.monotonic, beforeWake.monotonic);
      await expect(visibleCode).toBeVisible();
      await page.clock.runFor(1000);
      await expect(visibleCode).toHaveCount(0, { timeout: 1000 });
      const afterTick = await wake.evaluate((probe) => probe.read());
      assert.equal(afterTick.monotonic - afterWake.monotonic, 1000);
      assert.deepEqual(afterTick.events, [], 'The code expires without a page wake event');
      console.log('Apollo MFA administrative code expired after a wall-clock jump without page events');
    } finally {
      await wake.evaluate((probe) => probe.dispose());
      await wake.dispose();
      await page.clock.setSystemTime(Date.now());
      await page.clock.resume();
    }
    await page.getByRole('button', { name: 'Cerrar recuperación MFA' }).click();
    await expect(opened.trigger).toBeFocused();

    const hideTarget = users['mfa-admin-hide'];
    await open(hideTarget);
    await review();
    const hideReceipt = await commit();
    assert.equal(commands.length, 2, 'Manual hiding starts with its own authorization');
    assert.equal(commands[1].user_id, hideTarget.id);
    assert.equal(hideReceipt.replayed, false);
    assert.match(hideReceipt.authorization_token, /^[a-f0-9]{64}$/);
    await expect(visibleCode).toHaveText(hideReceipt.authorization_token);
    await expect(visibleCode).toBeVisible();
    await page.getByRole('button', { name: 'Ocultar autorización personal', exact: true }).click();
    assert.equal(await visibleCode.count(), 0, 'Click immediately removes the live code');
    await page.reload();
    await verified();
    await expect(page.getByText(receipt.authorization_token, { exact: true })).toHaveCount(0);
    await expect(page.getByText(hideReceipt.authorization_token, { exact: true })).toHaveCount(0);
    await expect(visibleCode).toHaveCount(0);
    assert.equal(commands.length, 2, 'Reload never recreates or recovers an authorization');
    await page.getByRole('button', { name: 'Administración', exact: true }).click();

    const lost = users['mfa-admin-rollback'];
    const lostBefore = snapshot(lost);
    await open(lost);
    await review();
    const malformed = async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      if (typeof body?.data?.authorization_token === 'string') secrets.push(body.data.authorization_token);
      assert.equal(response.status(), 200, 'Uncertainty control must execute a real successful mutation');
      await expect(page.getByRole('button', { name: 'Cerrar recuperación MFA' })).toBeDisabled();
      await expect(page.getByRole('button', { name: 'Cerrar sesión' })).toBeDisabled();
      await expect(page.getByLabel('Perfil disponible')).toBeDisabled();
      await expect(page.getByRole('button', { name: 'Actualizar perfiles' })).toBeDisabled();
      await expect(page.getByRole('button', { name: 'Administración', exact: true })).toBeDisabled();
      assert.equal(commands.length, 3, 'In-flight authorization retains its only intent');
      await route.fulfill({ response, json: { data: {} } });
    };
    await page.route(`**${endpoint}`, malformed, { times: 1 });
    try {
      await commit();
    } finally {
      await page.unroute(`**${endpoint}`, malformed);
    }
    await expect(page.getByRole('region', { name: 'Autorizar recuperación MFA', exact: true }).getByRole('alert')).toContainText('Resultado no verificado');
    await expect(page.getByLabel('Perfil disponible')).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Actualizar perfiles' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Administración', exact: true })).toBeDisabled();
    await expect(page.getByRole('region', { name: 'Autorizar recuperación MFA', exact: true }).getByRole('alert')).toBeFocused();
    await expect(page.getByRole('button', { name: 'Cerrar recuperación MFA' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Cerrar sesión' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Cerrar sesión' })).toHaveAccessibleDescription(
      /espera el resultado o reconcilia la autorización MFA pendiente/,
    );
    await expect(page.locator('code')).toHaveCount(0);
    assert.equal(commands.length, 3, 'No automatic retry of the uncertain authorization');
    const lostAfter = snapshot(lost);
    unchangedCredentials(lostBefore, lostAfter);
    await audit();
    await shot('mfa-administration-uncertain');
    const replayResponse = page.waitForResponse(
      (response) => response.request().method() === 'POST' && new URL(response.url()).pathname === endpoint,
    );
    await page.getByRole('button', { name: 'Reconciliar la misma autorización' }).click();
    const response = await replayResponse;
    const replay = (await response.json()).data;
    assert.equal(response.status(), 200);
    assert.equal(replay.replayed, true);
    assert.equal(replay.authorization_token, null);
    await expect(page.getByRole('button', { name: 'Cerrar recuperación MFA' })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Cerrar sesión' })).toBeEnabled();
    await expect(page.getByLabel('Perfil disponible')).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Actualizar perfiles' })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Administración', exact: true })).toBeEnabled();
    await expect(page.getByText(/El replay no recupera el secreto/)).toBeVisible();
    assert.deepEqual(commands[3], commands[2], 'Explicit reconciliation preserves UUID and complete intent');
    assert.deepEqual(snapshot(lost), lostAfter, 'Replay does not revoke, issue or audit twice');
    await expect(page.locator('code')).toHaveCount(0);
    await widths('mfa-administration-replay');
    await page.getByRole('button', { name: 'Preparar una autorización nueva' }).click();
    await expect(page.getByLabel('Motivo de la recuperación MFA')).toHaveValue('');
    await expect(page.getByLabel(/Verifiqué personalmente/)).not.toBeChecked();
    assert.equal(commands.length, 4, 'Fresh GET/constance cannot automatically authorize');
    await page.getByRole('button', { name: 'Cerrar recuperación MFA' }).click();
    assert.deepEqual(await page.evaluate(() => ({ local: localStorage.length, session: sessionStorage.length })), {
      local: 0,
      session: 0,
    });
    await logout();
    console.log('Apollo MFA administrative browser verified');
  } finally {
    page.off('request', observe);
    if (priorSession) await priorSession.close();
  }
}
