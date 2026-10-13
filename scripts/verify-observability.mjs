import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, unlinkSync, writeFileSync, mkdtempSync, mkdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { waitForPostgres } from './core/postgres.mjs';
import { assertCheckout, core, php, root, run } from './core/runtime.mjs';
import { checkSafeProducers } from '../tests/observability/http.mjs';
import { checkQueueTimeoutWorker } from '../tests/observability/timeout-worker.mjs';
import { checkDedicatedObservation } from '../tests/observability/dedicated.mjs';

const mode = process.argv[2] ?? 'integration';
const testRoot = resolve(root, 'tests/observability');
const moduleRoot = resolve(root, 'modules/Apollo/Platform');
assertCheckout();
for (const path of ['bootstrap/cache/config.php', 'bootstrap/cache/routes-v7.php']) {
  assert.ok(!existsSync(resolve(core, path)), 'Cached application configuration is not allowed in disposable diagnostics tests');
}
const env = { ...process.env, APP_ENV: 'testing', APP_DEBUG: 'false',
  APP_CONFIG_CACHE: resolve(core, 'bootstrap/cache/config.php'), APOLLO_OPERATOR_ID: 'operator-a',
  APP_KEY: `base64:${randomBytes(32).toString('base64')}`, DB_CONNECTION: 'sqlite', DB_DATABASE: ':memory:',
  DB_URL: '', DATABASE_URL: '', CACHE_STORE: 'array', SESSION_DRIVER: 'array', QUEUE_CONNECTION: 'sync', MAIL_MAILER: 'array' };
function files(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = resolve(directory, entry.name);
    return entry.isDirectory() ? files(path) : [path];
  });
}
if (mode === 'dedicated') {
  await checkDedicatedObservation();
} else if (mode === 'unit') {
  const output = run(php, [resolve(testRoot, 'composition.php')], { env });
  assert.match(output, /Apollo safe producer composition verified/);
  console.log(output);
} else if (mode === 'timeouts') {
  const storage = realpathSync(mkdtempSync(resolve(tmpdir(), 'apollo-observation-timeouts-')));
  try {
    for (const directory of ['app/private', 'logs', 'framework/cache', 'framework/views', 'framework/sessions']) mkdirSync(resolve(storage, directory), { recursive: true });
    const output = run(php, [resolve(testRoot, 'timeout-events.php')], {
      env: { ...env, APOLLO_OBSERVATION_STORAGE: storage },
    });
    assert.match(output, /Apollo queue timeout event integration verified/);
    console.log(output);
  } finally {
    assert.ok(realpathSync(storage) === storage && storage.startsWith(realpathSync(tmpdir())) && storage.includes('apollo-observation-timeouts-'));
    rmSync(storage, { recursive: true });
  }
} else if (mode === 'quality') {
  for (const path of [moduleRoot, testRoot].flatMap(files).filter(path => path.endsWith('.php'))) run(php, ['-l', path]);
  console.log(run(php, ['vendor/bin/pint', '--test', moduleRoot, testRoot,
    resolve(root, 'modules/Apollo/Identity/src/Interfaces/SessionBoundary.php')]));
  console.log(run(php, ['vendor/bin/phpstan', 'analyse', resolve(moduleRoot, 'src'),
    `--autoload-file=${resolve(root, 'apps/apollo/bootstrap.php')}`, '--level=5', '--no-progress', '--memory-limit=512M'], { env }));
  console.log('Apollo safe producer quality verified');
} else if (mode === 'integration' || mode === 'timeout-worker') {
  if (mode === 'timeout-worker') {
    assert.match(run(php, ['-r', 'if (!extension_loaded("pcntl")) { fwrite(STDERR, "Real queue deadline verification requires PCNTL.\\n"); exit(1); } echo "PCNTL available";']), /PCNTL available/);
  }
  const storage = realpathSync(mkdtempSync(resolve(tmpdir(), 'apollo-observation-')));
  for (const directory of ['app/private', 'logs', 'framework/cache', 'framework/views', 'framework/sessions']) mkdirSync(resolve(storage, directory), { recursive: true });
  const name = `apollo-observation-${randomUUID()}`;
  const password = randomBytes(24).toString('hex');
  const markerFile = resolve(core, '.env.testing');
  const marker = `# Disposable observation integration: ${name}\n`;
  const integrationEnv = { ...env, POSTGRES_PASSWORD: password, DB_PASSWORD: password, DB_CONNECTION: 'pgsql',
    DB_HOST: '127.0.0.1', DB_USERNAME: 'postgres', DB_DATABASE: 'apollo_observation_test',
    APOLLO_TEST_CONTAINER: name, QUEUE_CONNECTION: 'database', CACHE_STORE: 'database', APOLLO_OBSERVATION_STORAGE: storage,
    APOLLO_DIAGNOSTIC_SENTINEL: `synthetic-private-${randomUUID()}@example.invalid /reset#token=synthetic-private-value` };
  let started = false;
  let created = false;
  let stage = 'owned-marker';
  try {
    if (mode === 'integration') {
      stage = 'safe-diagnostic-schema';
      assert.match(run(php, [resolve(testRoot, 'diagnostics.php')], { env: integrationEnv }), /Apollo safe diagnostic schema verified/);
      stage = 'concurrent-telemetry';
      const writers = Array.from({ length: 4 }, () => new Promise((done, reject) => {
        const child = spawn(php, [resolve(testRoot, 'concurrent.php')], { cwd: root, env: integrationEnv, windowsHide: true, stdio: ['ignore', 'ignore', 'ignore'] });
        let failed = false;
        const timer = setTimeout(() => { failed = true; child.kill('SIGKILL'); }, 30000);
        child.once('error', () => { failed = true; });
        // Settle only after this exact child is terminal. A failed sibling must
        // never trigger storage cleanup while another writer still owns it.
        child.once('close', code => { clearTimeout(timer); !failed && code === 0 ? done() : reject(new Error('Concurrent telemetry failed.')); });
      }));
      const settled = await Promise.allSettled(writers);
      assert.ok(settled.every(result => result.status === 'fulfilled'), 'All owned telemetry writers must finish');
      const concurrent = JSON.parse(readFileSync(resolve(storage, 'app/private/observability-concurrent/red.json'), 'utf8'));
      assert.equal(Object.values(concurrent.minutes).reduce((sum, routes) => sum + routes.queue.requests, 0), 400);
      stage = 'observation-edge-cases';
      assert.match(run(php, [resolve(testRoot, 'edge-cases.php')], { env: integrationEnv }), /Apollo observation edge cases verified/);
      stage = 'telemetry-primitives';
      assert.match(run(php, [resolve(testRoot, 'telemetry.php')], { env: integrationEnv }), /Apollo telemetry primitives verified/);
    }
    stage = 'owned-marker';
    writeFileSync(markerFile, marker, { flag: 'wx' });
    created = true;
    stage = 'postgres-start';
    run('docker', ['run', '--detach', '--rm', '--name', name, '--label', 'app=apollo-observation-test',
      '-e', 'POSTGRES_PASSWORD', '-e', 'POSTGRES_DB=apollo_observation_test', '-p', '127.0.0.1::5432', 'postgres:16'], { env: integrationEnv });
    started = true;
    const port = run('docker', ['port', name, '5432/tcp']);
    assert.match(port, /^127\.0\.0\.1:\d+$/);
    integrationEnv.DB_PORT = port.split(':')[1];
    stage = 'postgres-readiness';
    await waitForPostgres(run, name, 'apollo_observation_test');
    stage = 'migrate';
    run(php, [resolve(root, 'apps/apollo/artisan'), 'migrate', '--force', '--no-interaction'], { env: integrationEnv });
    if (mode === 'timeout-worker') {
      stage = 'pcntl-timeout-worker';
      checkQueueTimeoutWorker(integrationEnv);
    } else {
      stage = 'http-worker-fixture';
      await checkSafeProducers(integrationEnv);
      console.log('Apollo safe producer integration verified');
      console.log('Safe producer diagnostics verified');
    }
  } catch (error) {
    // Do not relay exception output from a diagnostic leakage test.
    const observed = typeof error.actual === 'number' ? `; observed=${error.actual}` : '';
    const expected = typeof error.expected === 'number' ? `; expected=${error.expected}` : '';
    const fixtureLine = /(?:Observation|Queue timeout worker) fixture failed at line (\d+)/.exec(error.stderr ?? '')?.[1];
    const recovery = error.code === 'recovery_unproven' && ['sent', 'requests', 'errors', 'slow'].every(key => Number.isSafeInteger(error[key]) && error[key] >= 0)
      ? `; sent=${error.sent}; requests=${error.requests}; errors=${error.errors}; slow=${error.slow}` : '';
    throw new Error(`Safe producer integration failed at ${error.observationStage ?? stage}${observed}${expected}${recovery}${fixtureLine ? `; fixture-line=${fixtureLine}` : ''}.`);
  } finally {
    try { if (started) run('docker', ['stop', name]); }
    finally {
      if (created && readFileSync(markerFile, 'utf8') === marker) unlinkSync(markerFile);
      assert.ok(realpathSync(storage) === storage && storage.startsWith(realpathSync(tmpdir())) && storage.includes('apollo-observation-'));
      rmSync(storage, { recursive: true });
    }
  }
} else throw new Error('Usage: node scripts/verify-observability.mjs unit|quality|integration|timeouts|timeout-worker|dedicated');
