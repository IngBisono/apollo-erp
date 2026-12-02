import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { checkAdministrationChanges } from './administration-changes-browser.mjs';

export async function checkAdministrationBrowser({ page, context, origin, users, fixture, enter, verified, logout, audit, screenshot, expect }) {
  const operator = users['manage-admin'];
  await enter(operator, { recovery_code: operator.recovery }); await verified();
  const session = await context.request.get(`${origin}/api/apollo/v1/session`, { headers: { Accept: 'application/json' } });
  assert.equal(session.status(), 200);
  const headers = { Accept: 'application/json', Origin: origin, 'X-CSRF-TOKEN': (await session.json()).data.csrf_token, 'X-Apollo-Membership': operator.membership };
  const grant = { operation_id: randomUUID(), user_id: users['manage-sales'].id, profile: 'operations',
    package_version: 1, branch_id: 'branch-a', active: true, expected_revision: 0, reason: 'Synthetic browser coverage',
    starts_at: new Date(Date.now() - 60000).toISOString().replace(/\.\d{3}Z$/, '+00:00') };
  // Real audited writes prepare only the disposable fixture, not a write UI.
  const created = await context.request.post(`${origin}/api/apollo/v1/identity/memberships`, { headers, data: grant });
  assert.equal(created.status(), 200); const target = (await created.json()).data;
  const changed = await context.request.patch(`${origin}/api/apollo/v1/identity/memberships/${target.id}`, {
    headers, data: { ...grant, operation_id: randomUUID(), expected_revision: 1, active: false, reason: 'Synthetic <script>plain text</script>' },
  });
  assert.equal(changed.status(), 200); assert.equal((await changed.json()).data.revision, 2);
  // Earlier real MFA scenarios legitimately append operator-wide audit events.
  // Preserve them; measure the baseline before adding the pagination control.
  const baselineResponse = await context.request.get(`${origin}/api/apollo/v1/identity/security-events?page=1`, { headers });
  assert.equal(baselineResponse.status(), 200);
  const baseline = await baselineResponse.json();
  assert.equal(baseline.has_more, false, 'Synthetic baseline must fit on one page');
  assert.ok(baseline.data.length <= 18, 'Pagination control must still span exactly two pages');
  fixture('security-events', operator.id);
  async function open() {
    await page.getByRole('button', { name: 'Administración', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Directorio de membresías · Página 1' })).toBeVisible();
    await expect(page.getByText('Cargando consulta administrativa…')).toHaveCount(0);
  }
  async function findHistory() {
    const button = page.getByRole('button', { name: new RegExp(`^Ver historial de .*membresía ${target.id}$`) });
    for (let count = 0; count < 5 && await button.count() === 0; count++) {
      await expect(page.getByRole('button', { name: 'Página siguiente', exact: true })).toBeEnabled();
      await page.getByRole('button', { name: 'Página siguiente', exact: true }).click();
      await expect(page.getByText('Cargando consulta administrativa…')).toHaveCount(0);
    }
    await expect(button).toBeVisible(); await button.focus(); await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Historial de membresía · Página 1' })).toBeFocused();
    await expect(page.getByText('Motivo: Synthetic <script>plain text</script>')).toBeVisible();
    assert.equal(await page.locator('.administrative-workspace script').count(), 0);
    assert.deepEqual(await page.locator('.administrative-records > li > p > strong').allTextContents(), ['Revisión 2', 'Revisión 1']);
    await expect(page.getByText('Alta inicial: no existía una versión anterior.')).toBeVisible();
    for (const width of [320, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 }); await audit();
      const snapshots = await page.locator('.snapshot-comparison').first().locator(':scope > div').evaluateAll(elements =>
        elements.map(element => { const box = element.getBoundingClientRect(); return { x: box.x, y: box.y }; }));
      assert.equal(snapshots.length, 2);
      if (width === 1440) assert.ok(snapshots[1].x > snapshots[0].x && Math.abs(snapshots[1].y - snapshots[0].y) < 1, 'Desktop history must compare snapshots side by side');
      if (width === 320) assert.ok(snapshots[1].y > snapshots[0].y, 'Mobile history must stack snapshots');
      await screenshot(`administration-history-${width}`, false);
    }
  }
  await open(); await findHistory();
  await page.getByRole('button', { name: 'Eventos de seguridad', exact: true }).focus(); await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Eventos de seguridad · Página 1' })).toBeFocused();
  assert.equal(await page.locator('.administrative-records > li').count(), 25);
  await expect(page.getByText('foreign-control')).toHaveCount(0);
  for (const width of [320, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 }); await audit(); await screenshot(`administration-security-${width}`, false);
  }
  await page.getByRole('button', { name: 'Página siguiente', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Eventos de seguridad · Página 2' })).toBeFocused();
  assert.equal(await page.locator('.administrative-records > li').count(), 32 + baseline.data.length - 25);
  await expect(page.getByRole('button', { name: 'Página siguiente', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Página anterior', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Eventos de seguridad · Página 1' })).toBeFocused();
  await page.getByRole('button', { name: 'Directorio', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Directorio de membresías · Página 1' })).toBeFocused();
  const details = page.locator('.administrative-records details').first();
  await details.locator('summary').focus(); await page.keyboard.press('Enter');
  await expect(details).toHaveAttribute('open', ''); await audit();
  await page.keyboard.press('Enter'); await expect(details).not.toHaveAttribute('open', '');
  for (const width of [320, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 }); await audit(); await screenshot(`administration-directory-${width}`, false);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await checkAdministrationChanges({ page, context, origin, headers, actor: operator, audit, screenshot, expect });
  // Hold a real response: prior rows must disappear until delivery, not look current.
  let release;
  const held = new Promise(done => { release = done; });
  await page.route('**/api/apollo/v1/identity/memberships?page=1', async route => {
    const response = await route.fetch(); assert.equal(response.status(), 200); await held; await route.fulfill({ response });
  }, { times: 1 });
  try {
    await page.getByRole('button', { name: 'Actualizar consulta' }).click();
    await expect(page.getByText('Cargando consulta administrativa…')).toBeVisible();
    assert.equal(await page.locator('.administrative-records > li').count(), 0);
    await audit(); await screenshot('administration-loading');
  } finally { release(); }
  await expect(page.getByText('Cargando consulta administrativa…')).toHaveCount(0);
  // Actual response protocol control; never invents backend authorization.
  await page.route('**/api/apollo/v1/identity/memberships?page=1', async route => {
    const response = await route.fetch(); assert.equal(response.status(), 200);
    const body = await response.json(); assert.ok(body.data.length > 0); body.data[0].operator_id = 'operator-b';
    await route.fulfill({ response, json: body });
  }, { times: 1 });
  await page.getByRole('button', { name: 'Actualizar consulta' }).click();
  await expect(page.getByRole('alert')).toContainText('No se pudo verificar');
  await expect(page.getByRole('alert')).toBeFocused();
  await expect(page.getByRole('navigation')).toHaveCount(0); await expect(page.getByText('operator-b', { exact: true })).toHaveCount(0);
  await audit(); await screenshot('administration-protocol-denial');
  await page.getByRole('button', { name: 'Actualizar perfiles' }).click();
  fixture('audit-branch', operator.id);
  await page.getByRole('button', { name: 'Actualizar perfiles' }).click(); await open();
  await expect(page.getByRole('button', { name: 'Eventos de seguridad', exact: true })).toBeDisabled();
  await expect(page.getByText(/requieren alcance de todo el operador/)).toBeVisible();
  const directory = await context.request.get(`${origin}/api/apollo/v1/identity/memberships?page=1`, { headers });
  assert.equal(directory.status(), 200); assert.ok((await directory.json()).data.every(row => row.branch_id === 'branch-a'));
  const restricted = await context.request.get(`${origin}/api/apollo/v1/identity/security-events`, { headers });
  assert.equal(restricted.status(), 403);
  await findHistory(); await audit(); await screenshot('administration-branch');
  fixture('audit-full', operator.id);
  await page.getByRole('button', { name: 'Actualizar perfiles' }).click(); await open();
  fixture('membership', operator.id);
  await page.getByRole('button', { name: 'Actualizar consulta' }).click();
  await expect(page.getByRole('alert')).toContainText('acceso ya no está disponible');
  await expect(page.getByRole('alert')).toBeFocused(); await expect(page.getByRole('navigation')).toHaveCount(0);
  assert.equal(await page.locator('.administrative-records > li').count(), 0);
  await audit(); await screenshot('administration-revoked'); await logout();
  await enter(users.operations); await verified();
  await expect(page.getByRole('button', { name: 'Administración', exact: true })).toHaveCount(0);
  for (const path of ['memberships', `memberships/${target.id}/history`, 'security-events']) {
    const denied = await context.request.get(`${origin}/api/apollo/v1/identity/${path}`, { headers: { Accept: 'application/json', 'X-Apollo-Membership': users.operations.membership } });
    assert.equal(denied.status(), 403, 'No read authorization merely by guessing an administrative URL');
  }
  await logout();
  console.log('Apollo administrative directory, history, security and revocation browser verified');
}
