import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { waitForPostgres } from './core/postgres.mjs';
import { assertCheckout, core, php, root, run } from './core/runtime.mjs';
import { checkSessions } from '../tests/identity/session-http.mjs';

assert.equal(process.argv[2], 'integration');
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
  QUEUE_CONNECTION: 'sync', MAIL_MAILER: 'array', BCRYPT_ROUNDS: '4', LOG_CHANNEL: 'stderr',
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
async function stop() {
  if (!server || server.exitCode !== null) return;
  const child = server;
  await new Promise((done, reject) => {
    const timer = globalThis.setTimeout(() => reject(new Error('Owned PHP server did not stop')), 10000);
    child.once('exit', () => { globalThis.clearTimeout(timer); done(); });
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
    cwd: root, env: { ...env, APP_URL: base, APOLLO_FRONTEND_ORIGIN: base, APOLLO_AUTH_TEST_ENABLED: enabled },
    windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', () => {});
  server.stderr.on('data', data => {
    logFragment += data.toString();
    const lines = logFragment.split('\n'); logFragment = lines.pop();
    for (const line of lines) {
      if (line.startsWith('{')) {
        try {
          const record = JSON.parse(line);
          const exception = record.context?.exception;
          if (expectedAuditFailure && exception?.class === 'Illuminate\\Database\\QueryException') {
            observedAuditFailure = true;
            continue;
          }
          // Preserve root-cause class/location, never messages, SQL, arguments or codes.
          errors += JSON.stringify({ event: record.message === 'apollo.session.failure' ? record.message : 'framework.failure',
            type: exception?.class ?? record.context?.type, location: exception?.file ?? record.context?.location }) + '\n';
        } catch { errors += 'Unreadable structured diagnostic\n'; }
      } else if (/Fatal error|PHP Warning|bootstrap failed/.test(line)) {
        errors += 'PHP process diagnostic failure\n';
      }
    }
  });
  server.on('error', error => { errors += error.code ?? 'PHP startup error'; });
  for (let i = 0; i < 40; i++) {
    assert.equal(server.exitCode, null, 'Owned PHP server exited early');
    try {
      const response = await fetch(`${base}/api/apollo/v1/session`, { signal: AbortSignal.timeout(2000) });
      assert.equal(response.status, enabled === '1' ? 200 : 404, `Session startup failed: ${response.status}`);
      return;
    } catch (error) {
      if (!(error instanceof TypeError) && error.name !== 'TimeoutError') throw error;
    }
    await setTimeout(250);
  }
  throw new Error('Session test server did not start');
}
try {
  writeFileSync(environmentFile, marker, { flag: 'wx' }); created = true;
  run('docker', ['run', '--detach', '--rm', '--name', name, '--label', 'app=apollo-session-test',
    '-e', 'POSTGRES_PASSWORD', '-e', 'POSTGRES_DB=apollo_session_test', '-p', '127.0.0.1::5432', 'postgres:16'], { env });
  started = true;
  const address = run('docker', ['port', name, '5432/tcp']);
  assert.match(address, /^127\.0\.0\.1:\d+$/); env.DB_PORT = address.split(':')[1];
  await waitForPostgres(run, name, 'apollo_session_test');
  run(php, [resolve(root, 'apps/apollo/artisan'), 'migrate', '--force', '--no-interaction'], { env });
  const fixture = (action, userId, input = {}) => {
    if (action === 'audit-fail') expectedAuditFailure = true;
    const result = run(php, [resolve(root, 'tests/identity/session-fixture.php'), action,
      ...(userId === undefined ? [] : [String(userId)])], { env, input: JSON.stringify(input) });
    if (['code', 'enrollment-code'].includes(action)) assert.ok(/^[0-9]{6}$/.test(result), `Fixture ${action} must return a valid code only`);
    else if (action !== 'seed') assert.ok(result.endsWith('Fixture action verified'), 'Fixture did not complete its assertions');
    if (action === 'audit-restore') { expectedAuditFailure = false; assert.ok(observedAuditFailure, 'Expected atomicity failure must be observed'); }
    return result;
  };
  assert.throws(() => fixture('oracle-fail'), 'Failed PHP assertions must not certify an empty result');
  const users = JSON.parse(fixture('seed'));
  const base = `http://127.0.0.1:${await port()}`;
  await start(base);
  await checkSessions(base, users, loginPassword, fixture, async () => { await stop(); await start(base); });
  await stop(); await start(base, '0');
  assert.equal((await fetch(`${base}/api/apollo/v1/session`)).status, 404);
  assert.equal(errors, '', 'Unexpected sanitized server diagnostics');
} catch (error) {
  throw new Error(`${error.stdout ?? ''}\n${error.stderr ?? ''}\n${error.message}\n${errors}`
    .replaceAll(password, '[redacted]').replaceAll(loginPassword, '[redacted]'));
} finally {
  try { await stop(); }
  finally {
    try { if (started) run('docker', ['stop', name]); }
    finally { if (created && readFileSync(environmentFile, 'utf8') === marker) unlinkSync(environmentFile); }
  }
}
console.log('Apollo session authentication HTTP verified');
