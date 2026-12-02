import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { checkContextBrowser } from './context-browser.mjs';
import { checkAdministrationBrowser } from './administration-browser.mjs';
import { checkMfaBrowser } from './mfa-browser.mjs';
import { checkMfaRecoveryBrowser } from './mfa-recovery-browser.mjs';
import { checkMfaAdministrationBrowser } from './mfa-administration-browser.mjs';
import { checkPasswordBrowser } from './password-browser.mjs';
import { identityAppearance } from './appearance-browser.mjs';
import { checkSupportBrowser } from './temporary-support-browser.mjs';

export async function checkSessionBrowser({ root, backend, origin, users, password, fixture, mail, supportOnly = false }) {
  const directory = resolve(root, 'apps/backoffice');
  const require = createRequire(resolve(directory, 'package.json'));
  const { chromium, expect } = require('@playwright/test');
  const { default: AxeBuilder } = require('@axe-core/playwright');
  const screenshots = resolve(directory, 'test-results/session-access');
  mkdirSync(screenshots, { recursive: true });
  const secrets = [password, ...Object.values(users).map(user => user.recovery)];
  let preview;
  let browser;
  let stage = 'startup';
  const failures = [];
  const requests = [];
  const responseStatuses = [];
  let consoleErrors = 0;
  let expectedErrorResponses = 0;
  try {
    // A new loopback-only preview belongs to this fixture, never the user's 4173 process.
    preview = spawn(process.execPath, [resolve(directory, 'node_modules/vite/bin/vite.js'), 'preview',
      '--host', '127.0.0.1', '--port', new URL(origin).port, '--strictPort'], {
      cwd: directory, env: { ...process.env, APOLLO_LAB_BACKEND_URL: backend },
      windowsHide: true, stdio: ['ignore', 'ignore', 'ignore'],
    });
    let startupError = false;
    preview.once('error', () => { startupError = true; });
    let ready = false;
    for (let index = 0; index < 40; index++) {
      assert.ok(!startupError && preview.exitCode === null, 'Owned preview must remain running');
      try {
        const result = await fetch(`${origin}/access`, { signal: AbortSignal.timeout(2000) });
        ready = result.status === 200 && (await result.text()).includes('/assets/');
        if (ready) break;
      } catch { /* Readiness only; bounded below, never masks a test failure. */ }
      await setTimeout(250);
    }
    assert.ok(ready, 'Built preview must become ready');
    browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' });
    const page = await context.newPage();
    page.on('pageerror', () => failures.push('uncaught browser exception'));
    page.on('console', message => {
      if (message.type() !== 'error') return;
      if (/^Failed to load resource: the server responded with a status of (401|403|409|419|422)\b/.test(message.text())) consoleErrors++;
      else failures.push('unexpected browser console error');
    });
    page.on('request', request => {
      if (new URL(request.url()).origin !== origin) failures.push('external browser request');
      if (request.method() === 'POST' && request.url().includes('/api/apollo/v1/session/')) requests.push(request);
    });
    page.on('response', response => {
      // Diagnostic journal contains only numeric status, never URL/body/cookies.
      if (new URL(response.url()).pathname.startsWith('/api/apollo/v1/')) responseStatuses.push(response.status());
      if ([401, 403, 419, 422].includes(response.status())) expectedErrorResponses++;
      else if (response.status() === 409 && stage === 'mandatory MFA and single-use recovery' && new URL(response.url()).pathname.endsWith('/session/login')) expectedErrorResponses++;
      else if (response.status() >= 400) failures.push(`unexpected HTTP ${response.request().method()} ${new URL(response.url()).pathname} status ${response.status()} during ${stage}`);
    });
    async function audit() {
      const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa']).analyze();
      assert.equal(result.violations.length, 0, 'Rendered state must have no automated AA violations');
      // axe marks label-content-name-mismatch experimental; explicitly cover
      // the visible button text used by speech-input users (WCAG 2.5.3).
      assert.ok(await page.locator('button[aria-label]').evaluateAll(buttons => buttons.every(button => {
        const normalized = value => value.replace(/\s+/g, ' ').trim().toLowerCase();
        const text = normalized(button.textContent ?? '');
        return !text || normalized(button.getAttribute('aria-label') ?? '').includes(text);
      })), 'Accessible button names must contain their visible labels');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'No horizontal overflow');
    }
    const appearance = identityAppearance({ page, root, audit, expect });
    async function screenshot(name, fullPage = true, mask = []) {
      await page.screenshot({ path: resolve(screenshots, `${name}.png`), fullPage, mask });
      await appearance.capture(name, mask);
    }
    async function enter(user, extra = {}, submittedPassword = password) {
      try { await expect(page.getByLabel('Contraseña', { exact: true })).toBeVisible(); }
      catch {
        const authenticatedScreen = await page.getByRole('heading', { name: 'Sesión verificada', exact: true }).isVisible();
        const uncertainScreen = await page.getByRole('button', { name: 'Verificar sesión', exact: true }).isVisible();
        throw new Error(`Login form unavailable: authenticated=${authenticatedScreen}, reconciliation=${uncertainScreen}, statuses=${responseStatuses.slice(-12).join(',')}`);
      }
      await page.getByLabel('Correo electrónico').fill(user.email);
      await page.getByLabel('Contraseña', { exact: true }).fill(submittedPassword);
      await page.getByLabel('Verificación adicional').selectOption(extra.code ? 'code' : extra.recovery_code ? 'recovery' : 'none');
      if (extra.code) await page.getByLabel('Código MFA', { exact: true }).fill(extra.code);
      if (extra.recovery_code) await page.getByLabel('Código de recuperación', { exact: true }).fill(extra.recovery_code);
      await page.getByRole('button', { name: 'Iniciar sesión', exact: true }).click();
    }
    async function verified() {
      const heading = page.getByRole('heading', { name: 'Sesión verificada', exact: true });
      await expect(heading).toBeVisible();
      await expect(heading).toBeFocused();
      const cookies = await context.cookies(origin);
      assert.ok(cookies.some(cookie => cookie.name === 'apollo_session' && cookie.httpOnly && cookie.sameSite === 'Lax'), 'Actual HTTP-only session cookie');
      await audit();
    }
    async function logout() {
      await page.getByRole('button', { name: 'Cerrar sesión', exact: true }).click();
      await expect(page.getByLabel('Contraseña', { exact: true })).toBeVisible();
      await expect(page.getByLabel('Correo electrónico')).toBeFocused();
    }
    async function pendingWrite(path, action, text) {
      // Delay only delivery of the real backend response, never its authorization result.
      let release;
      const held = new Promise(done => { release = done; });
      await page.route(`**/api/apollo/v1/session/${path}`, async route => {
        const response = await route.fetch();
        assert.equal(response.status(), 200, 'Pending control must execute a successful real mutation');
        await held;
        await route.fulfill({ response });
      }, { times: 1 });
      try {
        await action();
        const progress = page.getByRole('status');
        await expect(progress).toHaveText(text);
        await expect(progress).toBeFocused();
        assert.equal(await progress.evaluate(element => element.closest('fieldset, [aria-busy=true]')), null);
        await audit(); await screenshot(`pending-${path}`);
      } finally { release(); }
    }
    if (!supportOnly) {
    stage = 'bootstrap and responsive keyboard access';
    await page.goto(`${origin}/access`);
    await expect(page.getByLabel('Contraseña', { exact: true })).toBeVisible();
    for (const width of [320, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await audit(); await screenshot(`login-${width}`);
    }
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Saltar al contenido' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('main')).toBeFocused();
    for (const label of ['Correo electrónico', 'Contraseña', 'Verificación adicional']) {
      await page.keyboard.press('Tab'); await expect(page.getByLabel(label, { exact: true })).toBeFocused();
    }
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Iniciar sesión', exact: true })).toBeFocused();
    const guest = await context.request.get(`${origin}/api/apollo/v1/identity`, { headers: { Accept: 'application/json' } });
    assert.equal(guest.status(), 401, 'Guest identity must be denied by backend');

    stage = 'known denial, cleared credentials and rotated-CSRF login';
    await page.getByLabel('Correo electrónico').fill(users.reservations.email);
    await page.getByLabel('Contraseña', { exact: true }).fill('deliberately-invalid-synthetic');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('alert')).toContainText('correo o la contraseña');
    await expect(page.getByRole('alert')).toBeFocused();
    await expect(page.getByLabel('Contraseña', { exact: true })).toHaveValue('');
    await audit(); await screenshot('denial');
    await pendingWrite('login', () => enter(users.reservations), 'Verificando credenciales…'); await verified();
    const identity = await context.request.get(`${origin}/api/apollo/v1/identity`, { headers: { Accept: 'application/json' } });
    assert.equal(identity.status(), 200); assert.equal((await identity.json()).data.user_id, users.reservations.id);
    const forbidden = await context.request.get(`${origin}/api/apollo/v1/identity/areas/finance`, {
      headers: { Accept: 'application/json', 'X-Apollo-Membership': users.reservations.membership },
    });
    assert.equal(forbidden.status(), 403, 'UI authentication must not grant another area');
    await screenshot('authenticated');
    await pendingWrite('logout', () => page.getByRole('button', { name: 'Cerrar sesión', exact: true }).click(), 'Cerrando sesión…');
    await expect(page.getByLabel('Correo electrónico')).toBeFocused();
    const logoutRequest = requests.find(request => request.url().endsWith('/logout'));
    assert.ok(logoutRequest && logoutRequest.postData() === null && logoutRequest.headers()['x-csrf-token'], 'Logout must use current CSRF without a body');

    stage = 'mandatory MFA and single-use recovery';
    await enter(users.finance);
    await expect(page.getByRole('alert')).toContainText('código de verificación válido');
    await audit(); await screenshot('mfa-required');
    await page.getByLabel('Verificación adicional').selectOption('recovery');
    await audit(); await screenshot('recovery-empty');
    await enter(users.finance, { recovery_code: users.finance.recovery }); await verified(); await logout();
    await enter(users.finance, { recovery_code: users.finance.recovery });
    await expect(page.getByRole('alert')).toContainText('código de verificación válido');
    await expect(page.getByLabel('Código de recuperación', { exact: true })).toHaveValue('');
    const code = fixture('code', users.administrator.id); secrets.push(code);
    await enter(users.administrator, { code }); await verified(); await logout();
    await enter(users.unenrolled);
    await expect(page.getByRole('alert')).toContainText('configurar MFA');

    stage = 'MFA enrollment and one-time recovery';
    await checkMfaBrowser({ page, context, origin, users, password, fixture, audit, screenshot, enter, verified, logout, secrets, expect });

    stage = 'personally authorized MFA recovery';
    fixture('clear-limits');
    await checkMfaRecoveryBrowser({ page, context, origin, users, password, fixture, audit, screenshot, enter, verified, logout, secrets, expect });

    stage = 'uncertain rejected login and guest focus reconciliation';
    await page.route('**/api/apollo/v1/session/login', async route => {
      const response = await route.fetch();
      assert.equal(response.status(), 422, 'Guest negative control must actually reject credentials');
      await route.fulfill({ response, json: {} });
    }, { times: 1 });
    const beforeRejected = requests.length;
    await enter(users.operations, {}, 'deliberately-invalid-synthetic');
    await expect(page.getByRole('alert')).toContainText('confirmar el resultado');
    await page.getByRole('button', { name: 'Verificar sesión' }).click();
    await expect(page.getByLabel('Correo electrónico')).toBeFocused();
    await expect(page.getByLabel('Contraseña', { exact: true })).toHaveValue('');
    assert.equal(requests.length, beforeRejected + 1, 'Guest reconciliation cannot repeat credentials');

    stage = 'uncertain login and manual reconciliation without credential retry';
    // Negative protocol control forwards the real POST first. It cannot fake authentication.
    await page.route('**/api/apollo/v1/session/login', async route => {
      const response = await route.fetch();
      assert.equal(response.status(), 200, 'Negative control requires actual successful login');
      await route.fulfill({ response, json: { data: { unexpected: 'synthetic-private-response' } } });
    }, { times: 1 });
    const before = requests.length;
    await enter(users.operations);
    await expect(page.getByRole('alert')).toContainText('confirmar el resultado');
    await expect(page.getByLabel('Contraseña', { exact: true })).toHaveCount(0);
    assert.equal(requests.length, before + 1, 'No automatic credential retry after uncertain response');
    await audit(); await screenshot('uncertain');
    await page.getByRole('button', { name: 'Verificar sesión' }).click(); await verified();
    assert.equal(requests.length, before + 1);

    stage = 'uncertain logout and manual session recheck';
    await page.route('**/api/apollo/v1/session/logout', async route => {
      const response = await route.fetch(); assert.equal(response.status(), 200);
      await route.fulfill({ response, json: {} });
    }, { times: 1 });
    const beforeLogout = requests.length;
    await page.getByRole('button', { name: 'Cerrar sesión', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('confirmar el resultado');
    await page.getByRole('button', { name: 'Verificar sesión' }).click();
    await expect(page.getByLabel('Contraseña', { exact: true })).toBeVisible();
    assert.equal(requests.length, beforeLogout + 1, 'No automatic logout retry');
    stage = 'scoped profiles and context navigation';
    fixture('clear-limits');
    await checkContextBrowser({ page, context, origin, users, fixture, enter, verified, logout, audit, screenshot, secrets, expect });
    stage = 'administrative read workspace';
    fixture('clear-limits');
    await checkAdministrationBrowser({ page, context, origin, users, fixture, enter, verified, logout, audit, screenshot, expect });
    stage = 'administrative personal MFA authorization';
    fixture('clear-limits');
    await checkMfaAdministrationBrowser({ page, context, origin, users, password, fixture, audit, screenshot, enter, verified, logout, secrets, expect });
    stage = 'password recovery, SMTP and preserved MFA';
    fixture('clear-limits');
    await checkPasswordBrowser({ page, context, origin, users, password, fixture, mail, audit, screenshot, enter, verified, logout, secrets, expect });
    }
    stage = 'temporary support administration and restricted access';
    fixture('clear-limits');
    await checkSupportBrowser({ page, context, origin, users, fixture, enter, verified, logout, audit, screenshot, expect });
    stage = 'privacy and diagnostics';
    const storage = await page.evaluate(() => ({ local: localStorage.length, session: sessionStorage.length }));
    assert.deepEqual(storage, { local: 0, session: 0 });
    for (const request of requests) {
      assert.ok(request.headers()['x-csrf-token'], 'Every UI mutation includes CSRF');
      assert.ok(!secrets.some(secret => request.url().includes(secret)), 'No credential in URL');
      if (request.url().endsWith('/login')) {
        const body = request.postDataJSON();
        assert.ok(!(Object.hasOwn(body, 'code') && Object.hasOwn(body, 'recovery_code')), 'Exactly one MFA method');
      }
    }
    assert.ok(consoleErrors <= expectedErrorResponses, 'Only explicit negative-control response errors allowed');
    assert.deepEqual(failures, [], 'Console, network and runtime checks');
    appearance.complete();
    await context.close();
  } catch (error) {
    // Even synthetic credentials must not leak in Playwright's assertion diagnostics.
    let message = String(error.message);
    for (const secret of secrets) message = message.replaceAll(secret, '[redacted]');
    throw new Error(`Session browser ${stage}: ${message}`);
  } finally {
    try { if (browser) await browser.close(); }
    finally {
      if (preview && preview.exitCode === null && preview.pid) await new Promise((done, reject) => {
        const timer = globalThis.setTimeout(() => reject(new Error('Owned preview did not stop')), 10000);
        preview.once('exit', () => { globalThis.clearTimeout(timer); done(); }); preview.kill();
      });
    }
  }
}
