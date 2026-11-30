import assert from 'node:assert/strict';
import { administrativeAttempts } from './administrative-attempts.mjs';

export async function checkContextBrowser({ page, context, origin, users, fixture, enter, verified, logout, audit, screenshot, secrets, expect }) {
  const labels = { reservations: 'Reservaciones', operations: 'Operaciones', sales: 'Ventas', finance: 'Finanzas', administration: 'Administración' };
  async function navigation(expected) {
    const nav = page.getByRole('navigation', { name: 'Áreas autorizadas' });
    await expect(nav).toBeVisible();
    assert.deepEqual(await nav.getByRole('button').allTextContents(), expected.map(area => labels[area]));
  }
  async function pendingContext(action) {
    let release;
    const held = new Promise(done => { release = done; });
    await page.route('**/api/apollo/v1/identity/context', async route => {
      const response = await route.fetch(); assert.equal(response.status(), 200);
      await held;
      await route.fulfill({ response });
    }, { times: 1 });
    try {
      await action();
      await expect(page.getByRole('status')).toHaveText('Verificando perfiles…');
      await expect(page.getByRole('navigation')).toHaveCount(0);
      await audit(); await screenshot('context-loading');
    } finally { release(); }
  }
  const target = users['mfa-admin-matrix-target'];
  for (const profile of ['reservations', 'operations', 'sales', 'finance', 'administrator']) {
    fixture('clear-limits');
    const user = profile === 'administrator' ? users.administrator : users[`mfa-negative-${profile}`];
    const extra = profile === 'administrator' ? { recovery_code: user.recovery } : { code: fixture('code', user.id) };
    if (extra.code) secrets.push(extra.code);
    if (profile === 'reservations') await pendingContext(() => enter(user, extra));
    else await enter(user, extra);
    await verified();
    const allowed = profile === 'administrator' ? Object.keys(labels) : [profile];
    await navigation(allowed);
    const session = await context.request.get(`${origin}/api/apollo/v1/session`, { headers: { Accept: 'application/json' } });
    assert.equal(session.status(), 200);
    const csrf = (await session.json()).data.csrf_token;
    assert.equal(typeof csrf, 'string');
    const before = fixture('authorization-state');
    const attempts = administrativeAttempts(target, profile);
    const request = ({ path, method, body }, membership, extraHeaders = {}) =>
      context.request.fetch(`${origin}/api/apollo/v1${path}`, {
        method, ...(body ? { data: body } : {}), headers: { Accept: 'application/json', Origin: origin,
          'X-CSRF-TOKEN': csrf, 'X-Apollo-Membership': membership, ...extraHeaders },
      });
    for (const { path, method, body } of attempts) {
      if (profile === 'administrator' && method !== 'GET') continue;
      const memberships = profile === 'administrator' ? [user.membership] : [user.membership, users.administrator.membership];
      for (const membership of memberships) {
        const response = await request({ path, method, body }, membership);
        assert.equal(response.status(), profile === 'administrator' ? 200 : 403,
          `Real ${profile} session must enforce ${method} ${path}`);
        assert.equal(response.headers()['cache-control'], 'no-store, private');
        if (profile === 'administrator') {
          const overridden = await request({ path, method }, membership, { 'X-Apollo-Operator': 'operator-b' });
          assert.equal(overridden.status(), 200, `Operator override must preserve access to ${path}`);
          assert.deepEqual(await overridden.json(), await response.json(), `Operator override must preserve the authorized result for ${path}`);
        } else {
          assert.equal((await response.json()).error.code, 'access_denied');
        }
      }
    }
    assert.equal(fixture('authorization-state'), before, `Direct administrative requests by ${profile} preserve canonical state`);
    if (profile === 'administrator') {
      const authorization = attempts.find(({ path }) => path === '/identity/mfa-recovery/authorizations');
      const response = await request(authorization, user.membership);
      assert.equal(response.status(), 200, 'MFA-verified administrator may authorize recovery');
      const { data: receipt } = await response.json();
      assert.equal(receipt.user_id, target.id);
      assert.equal(receipt.revision, 1);
    }
    for (const area of allowed) {
      const trigger = page.getByRole('button', { name: labels[area], exact: true });
      await trigger.focus();
      await expect(trigger).toBeFocused();
      // Observe the actual request before asserting presentation; an absent region
      // alone cannot distinguish a lost keyboard action from a server rejection.
      const [response] = await Promise.all([
        page.waitForResponse(response => response.request().method() === 'GET' &&
          new URL(response.url()).pathname === `/api/apollo/v1/identity/areas/${area}`, { timeout: 15000 }),
        page.keyboard.press('Enter'),
      ]);
      assert.equal(response.status(), 200, 'Area navigation must authorize through the real server');
      const result = page.getByRole('region', { name: `${labels[area]}: acceso verificado` });
      await expect(result).toBeVisible();
      if (area === 'administration') {
        await expect(page.getByRole('heading', { name: 'Consultas administrativas', exact: true })).toBeVisible();
      } else {
        await expect(result).toBeFocused();
        await expect(result).toContainText('todavía no está implementado');
      }
    }
    if (profile !== 'administrator') {
      const forbidden = await context.request.get(`${origin}/api/apollo/v1/identity/areas/${profile === 'finance' ? 'administration' : 'finance'}`, {
        headers: { Accept: 'application/json', 'X-Apollo-Membership': user.membership },
      });
      assert.equal(forbidden.status(), 403, 'Hiding a button cannot replace backend authorization');
    }
    const foreign = await context.request.get(`${origin}/api/apollo/v1/identity/context`, {
      headers: { Accept: 'application/json', 'X-Apollo-Membership': users[profile === 'sales' ? 'operations' : 'sales'].membership },
    });
    assert.equal(foreign.status(), 403, 'Cannot select another user membership');
    if (profile === 'sales') await expect(page.getByText('Solo tus registros asignados')).toBeVisible();
    if (profile === 'administrator') {
      for (const width of [320, 768, 1024, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await audit(); await screenshot(`context-admin-${width}`);
      }
    }
    await audit(); await screenshot(`authorization-profile-${profile}`); await logout();
  }

  fixture('context-add-operations', users.sales.id);
  await enter(users.sales); await verified();
  const select = page.getByLabel('Perfil disponible');
  await expect(select).toBeVisible();
  await expect(page.getByRole('navigation')).toHaveCount(0);
  const identity = await context.request.get(`${origin}/api/apollo/v1/identity`, { headers: { Accept: 'application/json' } });
  assert.equal(identity.status(), 200);
  const memberships = (await identity.json()).data.memberships;
  assert.equal(memberships.length, 2);
  const operations = memberships.find(item => item.profile === 'operations');
  assert.ok(operations);
  await audit(); await screenshot('context-choose');
  fixture('context-move-operations', users.sales.id);
  await select.focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('navigation')).toBeVisible();
  await select.selectOption(operations.id);
  await navigation(['operations']);
  await expect(page.getByText('branch-b', { exact: true })).toBeVisible();
  assert.equal(await select.locator('option:checked').textContent(), 'Operaciones · branch-b');
  await select.selectOption(users.sales.membership);
  await navigation(['sales']);
  await expect(page.getByRole('button', { name: 'Operaciones', exact: true })).toHaveCount(0);
  await select.selectOption(operations.id); await navigation(['operations']);
  await audit(); await screenshot('context-operations-branch');

  // Revoke in the real database after the UI has its former projection.
  fixture('context-revoke-operations', users.sales.id);
  await page.getByRole('button', { name: 'Operaciones', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('acceso ya no está disponible');
  await expect(page.getByRole('alert')).toBeFocused();
  await expect(page.getByRole('navigation')).toHaveCount(0);
  await expect(page.getByText('branch-b', { exact: true })).toHaveCount(0);
  await audit(); await screenshot('context-revoked');
  await page.getByRole('button', { name: 'Actualizar perfiles' }).click();
  await navigation(['sales']);

  // Protocol negative control cannot invent a successful authorization.
  await page.route('**/api/apollo/v1/identity/areas/sales', async route => {
    const response = await route.fetch(); assert.equal(response.status(), 200);
    const body = await response.json(); body.data.scope.operator_id = 'operator-b';
    await route.fulfill({ response, json: body });
  }, { times: 1 });
  await page.getByRole('button', { name: 'Ventas', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('No se pudo verificar');
  await expect(page.getByRole('navigation')).toHaveCount(0);
  await expect(page.getByText('operator-b', { exact: true })).toHaveCount(0);
  await audit(); await screenshot('context-protocol-denial');
  await page.getByRole('button', { name: 'Actualizar perfiles' }).click();
  await navigation(['sales']);
  fixture('membership', users.sales.id);
  await page.getByRole('button', { name: 'Ventas', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('acceso ya no está disponible');
  await expect(page.getByRole('navigation')).toHaveCount(0);
  await logout();
  console.log('Apollo administrative authorization matrix browser verified');
  console.log('Apollo scoped context profiles, switching and revocation verified');
}
