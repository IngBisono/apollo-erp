import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, dirname, resolve } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { waitForPostgres } from './core/postgres.mjs';
import { assertCheckout, core, php, root, run } from './core/runtime.mjs';
import { checkCatalogSessions, checkExcursionSessions, checkOperationSessions, checkPartySessions, checkRateSessions, checkReservationSessions, checkSessions } from '../tests/identity/session-http.mjs';
import { smtpSink } from '../tests/identity/smtp-sink.mjs';
import { sessionDiagnostic } from '../tests/identity/diagnostic-record.mjs';

assert.equal(process.argv[2], 'integration');
assert.ok(process.argv[3] === undefined || ['password', 'administration', 'catalog', 'parties', 'rates', 'reservations', 'operations', 'excursions', 'contracts', 'ui', 'fencing', 'mfa-administration', 'mfa-recovery', 'support', 'support-ui'].includes(process.argv[3]), 'Only known diagnostic phases are supported');
const supportOnly = process.argv[3] === 'support';
const mfaRecoveryOnly = process.argv[3] === 'mfa-recovery';
const mfaAdministrationOnly = process.argv[3] === 'mfa-administration';
const fencingOnly = process.argv[3] === 'fencing';
const passwordOnly = process.argv[3] === 'password';
const administrationOnly = process.argv[3] === 'administration';
const contractMode = process.argv[3] === 'contracts';
const catalogOnly = process.argv[3] === 'catalog';
const partiesOnly = process.argv[3] === 'parties';
const ratesOnly = process.argv[3] === 'rates';
const reservationsOnly = process.argv[3] === 'reservations';
const excursionsOnly = process.argv[3] === 'excursions';
const operationsOnly = process.argv[3] === 'operations';
const supportBrowserOnly = process.argv[3] === 'support-ui';
const browserMode = process.argv[3] === 'ui' || supportBrowserOnly;
let responseContract;
if (contractMode || catalogOnly || partiesOnly || ratesOnly || reservationsOnly || excursionsOnly || operationsOnly) {
  const { createResponseContract } = await import('../tools/api-contracts/response-contract.mjs');
  responseContract = createResponseContract(JSON.parse(readFileSync(resolve(root, 'docs/contracts/platform-v1.openapi.json'), 'utf8')), { validateRequests: true });
}
assertCheckout();
for (const path of ['bootstrap/cache/config.php', 'bootstrap/cache/routes-v7.php']) assert.ok(!existsSync(resolve(core, path)));
const name = `apollo-session-${randomUUID()}`;
const password = randomBytes(24).toString('hex');
const loginPassword = randomBytes(32).toString('hex');
const env = { ...process.env, APP_ENV: 'testing', APP_DEBUG: 'false', APP_KEY: `base64:${randomBytes(32).toString('base64')}`,
  APOLLO_OPERATOR_ID: 'operator-a', APOLLO_AUTH_TEST_ENABLED: '1', APOLLO_AUTH_TEST_PASSWORD: loginPassword,
  APOLLO_TEST_CONTAINER: name, DB_CONNECTION: 'pgsql', DB_HOST: '127.0.0.1', DB_DATABASE: 'apollo_session_test',
  DB_USERNAME: 'postgres', DB_PASSWORD: password, POSTGRES_PASSWORD: password, DB_URL: '', DATABASE_URL: '',
  SESSION_DRIVER: 'database', SESSION_COOKIE: 'apollo_session', SESSION_DOMAIN: '', SESSION_SECURE_COOKIE: 'false',
  SESSION_HTTP_ONLY: 'true', SESSION_SAME_SITE: 'lax', CACHE_STORE: 'database',
  QUEUE_CONNECTION: 'database', MAIL_MAILER: 'smtp', MAIL_HOST: '127.0.0.1', MAIL_URL: '(null)',
  MAIL_USERNAME: '', MAIL_PASSWORD: '', MAIL_FROM_ADDRESS: 'apollo@example.invalid', BCRYPT_ROUNDS: '4', LOG_CHANNEL: 'stderr',
  LOG_STDERR_FORMATTER: 'Monolog\\Formatter\\JsonFormatter',
};
const environmentFile = resolve(core, '.env.testing');
const marker = `# Disposable session integration: ${name}\n`;
let started = false;
let created = false;
let server;
let errors = '';
let logFragment = '';
let expectedAuditFailure = false;
let observedAuditFailure = false;
let expectedRecoveryUnavailable = false;
let observedRecoveryUnavailable = false;
let smtp;
let storage;
async function drainMail() {
  const worker = spawn(php, [resolve(root, 'apps/apollo/artisan'), 'queue:work', 'database',
    '--stop-when-empty', '--tries=1', '--max-time=15', '--no-interaction'], { cwd: root, env, windowsHide: true, stdio: 'ignore' });
  await new Promise((done, reject) => {
    const timer = globalThis.setTimeout(() => { worker.kill(); reject(new Error('Owned mail worker timeout')); }, 30000);
    worker.once('error', () => { globalThis.clearTimeout(timer); reject(new Error('Owned mail worker failed to start')); });
    worker.once('exit', code => {
      globalThis.clearTimeout(timer);
      if (code === 0) done(); else reject(new Error('Owned mail worker failed'));
    });
  });
}
async function stop() {
  if (!server || server.exitCode !== null) return;
  const child = server;
  await new Promise((done, reject) => {
    const timer = globalThis.setTimeout(() => reject(new Error('Owned PHP server did not stop')), 10000);
    child.once('close', () => { globalThis.clearTimeout(timer); done(); });
    child.kill();
  });
}
async function port() {
  const listener = createServer();
  await new Promise(done => listener.listen(0, '127.0.0.1', done));
  const result = listener.address().port;
  await new Promise(done => listener.close(done));
  return result;
}
async function start(base, enabled = '1') {
  server = spawn(php, ['-d', 'display_errors=0', '-S', new URL(base).host, resolve(root, 'apps/apollo/session-test-router.php')], {
    cwd: root, env: { ...env, APP_URL: base, APOLLO_AUTH_TEST_ENABLED: enabled },
    windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', () => {});
  server.stderr.on('data', data => {
    logFragment += data.toString();
    const lines = logFragment.split('\n'); logFragment = lines.pop();
    for (const line of lines) {
      if (line.startsWith('{')) {
        try {
          const record = sessionDiagnostic(line);
          if (record.event === 'api.completed') continue;
          if (record.event === 'exception.reported') {
            if (expectedAuditFailure && record.failure_category === 'database') {
              observedAuditFailure = true;
              continue;
            }
            if (expectedRecoveryUnavailable && record.failure_category === 'runtime') {
              observedRecoveryUnavailable = true;
              continue;
            }
            errors += 'Apollo unexpected producer failure\n';
            continue;
          }
          // A legacy diagnostic must not certify a producer guard regression.
          errors += 'Apollo unsupported producer diagnostic\n';
        } catch { errors += 'Unreadable structured diagnostic\n'; }
      } else if (/Fatal error|PHP Warning|bootstrap failed/.test(line)) {
        errors += 'PHP process diagnostic failure\n';
      }
    }
  });
  server.on('error', error => { errors += error.code ?? 'PHP startup error'; });
  const deadline = Date.now() + 45_000;
  let lastTransportFailure;
  while (Date.now() < deadline) {
    assert.equal(server.exitCode, null, 'Owned PHP server exited early');
    try {
      const response = await fetch(`${base}/api/apollo/v1/session`, {
        signal: AbortSignal.timeout(Math.min(15_000, Math.max(1, deadline - Date.now()))),
      });
      assert.equal(response.status, enabled === '1' ? 200 : 404, `Session startup failed: ${response.status}`);
      return;
    } catch (error) {
      if (!(error instanceof TypeError) && error.name !== 'TimeoutError') throw error;
      lastTransportFailure = error.cause?.code ?? error.name;
    }
    await setTimeout(250);
  }
  throw new Error('Session test server did not start: ' + lastTransportFailure);
}
try {
  storage = realpathSync(mkdtempSync(resolve(tmpdir(), 'apollo-session-storage-')));
  assert.equal(dirname(storage), realpathSync(tmpdir()), 'Session storage must be inside the temporary directory');
  for (const directory of ['app/private', 'logs', 'framework/cache', 'framework/views', 'framework/sessions']) {
    mkdirSync(resolve(storage, directory), { recursive: true });
  }
  env.LARAVEL_STORAGE_PATH = storage;
  smtp = await smtpSink(); env.MAIL_PORT = String(smtp.port);
  writeFileSync(environmentFile, marker, { flag: 'wx' }); created = true;
  run('docker', ['run', '--detach', '--rm', '--name', name, '--label', 'app=apollo-session-test',
    '-e', 'POSTGRES_PASSWORD', '-e', 'POSTGRES_DB=apollo_session_test', '-p', '127.0.0.1::5432', 'postgres:16'], { env });
  started = true;
  const address = run('docker', ['port', name, '5432/tcp']);
  assert.match(address, /^127\.0\.0\.1:\d+$/); env.DB_PORT = address.split(':')[1];
  await waitForPostgres(run, name, 'apollo_session_test');
  run(php, [resolve(root, 'apps/apollo/artisan'), 'migrate', '--force', '--no-interaction'], { env });
  const fixture = (action, userId, input = {}) => {
    if (['audit-fail', 'mfa-admin-reject-grant'].includes(action)) { expectedAuditFailure = true; observedAuditFailure = false; }
    const result = run(php, [resolve(root, 'tests/identity/session-fixture.php'), action,
      ...(userId === undefined ? [] : [String(userId)])], { env, input: JSON.stringify(input) });
    if (['code', 'enrollment-code', 'mfa-recovery-code'].includes(action)) assert.ok(/^[0-9]{6}$/.test(result), `Fixture ${action} must return a valid code only`);
    else if (action === 'authorization-state') assert.match(result, /^[a-f0-9]{64}$/);
    else if (action === 'password-literal') assert.match(result, /^\$2y\$04\$.{53}$/);
    else if (!['seed', 'password-state', 'mfa-admin-state', 'catalog-fixtures', 'parties-seed'].includes(action)) assert.ok(result.endsWith('Fixture action verified'), 'Fixture did not complete its assertions');
    if (['audit-restore', 'mfa-admin-restore-grant'].includes(action)) { expectedAuditFailure = false; assert.ok(observedAuditFailure, 'Expected atomicity failure must be observed'); }
    return result;
  };
  assert.throws(() => fixture('oracle-fail'), 'Failed PHP assertions must not certify an empty result');
  if (catalogOnly || contractMode) {
    const result = run(php, [resolve(root, 'tests/catalog/integration.php')], { env });
    assert.match(result, /Apollo catalog PostgreSQL restrictions and concurrency verified/);
    console.log(result);
  }
  if (partiesOnly || contractMode) {
    const result = run(php, [resolve(root, 'tests/parties/integration.php')], { env });
    assert.match(result, /Apollo parties PostgreSQL partner integrity, concurrency, audit and canonical paging verified/);
    console.log(result);
  }
  if (ratesOnly || contractMode) {
    const result = run(php, [resolve(root, 'tests/rates/integration.php')], { env });
    assert.match(result, /Apollo transfer rates PostgreSQL constraints, audit and exclusion verified/);
    console.log(result);
  }
  if (reservationsOnly || contractMode) {
    const result = run(php, [resolve(root, 'tests/reservations/integration.php')], { env });
    assert.match(result, /Apollo reservations PostgreSQL constraints, sequences, concurrency and audit verified/);
    console.log(result);
  }
  if (excursionsOnly || contractMode) {
    const result = run(php, [resolve(root, 'tests/excursions/integration.php')], { env });
    assert.match(result, /Apollo excursions PostgreSQL constraints, uniqueness, concurrency and audit verified/);
    console.log(result);
  }
  if (operationsOnly || contractMode) {
    const result = run(php, [resolve(root, 'tests/operations/integration.php')], { env });
    assert.match(result, /Apollo operations PostgreSQL sync, transactions, concurrency and audit verified/);
    console.log(result);
  }
  const users = JSON.parse(fixture('seed', catalogOnly || partiesOnly || ratesOnly || reservationsOnly || excursionsOnly || operationsOnly ? 'catalog' : undefined));
  if (partiesOnly) env.APOLLO_PARTIES_TEST_DISPATCH_MEMBERSHIP = users.operations.membership;
  const base = `http://127.0.0.1:${await port()}`;
  const frontend = browserMode ? `http://127.0.0.1:${await port()}` : base;
  // The HTTP server and separate worker must share the trusted origin too.
  Object.assign(env, { APP_URL: base, APOLLO_FRONTEND_ORIGIN: frontend });
  await start(base);
  const originalFetch = globalThis.fetch;
  let contractCoverage;
  try {
    if (responseContract) globalThis.fetch = async (input, init) => {
      const request = new Request(input, init);
      assert.equal(new URL(request.url).origin, base, 'Contract exercise must stay on its disposable server');
      const capturedRequest = request.clone();
      const response = await originalFetch(request);
      try { await responseContract.observe(request.url, request.method, response, capturedRequest); }
      catch (error) { error.name = 'ContractConformanceError'; throw error; }
      return response;
    };
    if (browserMode) {
      const { checkSessionBrowser } = await import('../tests/identity/session-browser.mjs');
      await checkSessionBrowser({ root, backend: base, origin: frontend, users, password: loginPassword, fixture,
        mail: { drain: drainMail, messages: smtp.messages }, supportOnly: supportBrowserOnly });
    } else if (!catalogOnly && !partiesOnly && !ratesOnly && !reservationsOnly && !excursionsOnly && !operationsOnly) await checkSessions(base, users, loginPassword, fixture, async (overrides = {}) => {
      if (overrides.MAIL_MAILER === 'log' || overrides.MAIL_URL === 'log://localhost') {
        expectedRecoveryUnavailable = true; observedRecoveryUnavailable = false;
      }
      if ((overrides.MAIL_MAILER === 'smtp' || overrides.MAIL_URL === '(null)') && expectedRecoveryUnavailable) {
        assert.ok(observedRecoveryUnavailable, 'Unsafe mail configuration must actually fail');
        expectedRecoveryUnavailable = false;
      }
      Object.assign(env, overrides); await stop(); await start(base);
    }, { drain: drainMail, messages: smtp.messages }, passwordOnly, administrationOnly, fencingOnly, mfaAdministrationOnly, mfaRecoveryOnly, supportOnly);
    if (contractMode || catalogOnly) {
      const catalogUsers = catalogOnly ? users : JSON.parse(fixture('seed', 'catalog'));
      await checkCatalogSessions(base, catalogUsers, loginPassword, fixture);
    }
    if (contractMode || partiesOnly) {
      const partyUsers = partiesOnly ? users : JSON.parse(fixture('seed', 'catalog'));
      await checkPartySessions(base, partyUsers, loginPassword, fixture);
    }
    if (contractMode || ratesOnly) {
      const rateUsers = ratesOnly ? users : JSON.parse(fixture('seed', 'catalog'));
      await checkRateSessions(base, rateUsers, loginPassword, fixture);
    }
    if (contractMode || reservationsOnly) {
      const reservationUsers = reservationsOnly ? users : JSON.parse(fixture('seed', 'catalog'));
      await checkReservationSessions(base, reservationUsers, loginPassword, fixture);
    }
    if (contractMode || excursionsOnly) {
      const excursionUsers = excursionsOnly ? users : JSON.parse(fixture('seed', 'catalog'));
      await checkExcursionSessions(base, excursionUsers, loginPassword, fixture);
    }
    if (contractMode || operationsOnly) {
      const operationUsers = operationsOnly ? users : JSON.parse(fixture('seed', 'catalog'));
      await checkOperationSessions(base, operationUsers, loginPassword, fixture);
    }
    if (contractMode) contractCoverage = responseContract.assertCoverage();
  } finally { globalThis.fetch = originalFetch; }
  if (contractCoverage) console.log(`Validated platform operations=${contractCoverage.operations}, responses=${contractCoverage.observations}`);
  await stop(); await start(base, '0');
  assert.equal((await fetch(`${base}/api/apollo/v1/session`)).status, 404);
  assert.ok(existsSync(resolve(storage, 'app/private/observability/red.json')), 'Session diagnostics must use the owned storage');
  assert.equal(errors, '', 'Unexpected sanitized server diagnostics');
} catch (error) {
  throw new Error(`${error.stdout ?? ''}\n${error.stderr ?? ''}\n${error.message}\n${errors}`
    .replaceAll(password, '[redacted]').replaceAll(loginPassword, '[redacted]'));
} finally {
  try { await stop(); }
  finally {
    try { if (started) run('docker', ['stop', name]); }
    finally {
      if (created && readFileSync(environmentFile, 'utf8') === marker) unlinkSync(environmentFile);
      try { if (smtp) await smtp.close(); }
      finally {
        if (storage) {
          assert.equal(realpathSync(storage), storage, 'Refuse redirected session storage');
          assert.equal(dirname(storage), realpathSync(tmpdir()));
          assert.match(basename(storage), /^apollo-session-storage-[a-zA-Z0-9]{6}$/);
          rmSync(storage, { recursive: true });
        }
      }
    }
  }
}
console.log(fencingOnly ? 'Apollo MFA recovery session fencing verified' : browserMode ? 'Apollo session browser integration verified' : passwordOnly ? 'Apollo password recovery integration verified' : administrationOnly ? 'Apollo membership administration integration verified' : 'Apollo session authentication HTTP verified');
if (responseContract) console.log('Apollo platform HTTP contract conformance verified');
if (responseContract) console.log('Apollo platform accepted-request conformance verified');
