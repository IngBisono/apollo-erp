import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { waitForPostgres } from './core/postgres.mjs';
import { assertCheckout, core, php, root, run } from './core/runtime.mjs';
import { checkSafeProducers } from '../tests/observability/http.mjs';

const mode = process.argv[2];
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
if (mode === 'unit') {
  const output = run(php, [resolve(testRoot, 'composition.php')], { env });
  assert.match(output, /Apollo safe producer composition verified/);
  console.log(output);
} else if (mode === 'quality') {
  for (const path of [moduleRoot, testRoot].flatMap(files).filter(path => path.endsWith('.php'))) run(php, ['-l', path]);
  console.log(run(php, ['vendor/bin/pint', '--test', moduleRoot, testRoot,
    resolve(root, 'modules/Apollo/Identity/src/Interfaces/SessionBoundary.php')]));
  console.log(run(php, ['vendor/bin/phpstan', 'analyse', resolve(moduleRoot, 'src'),
    `--autoload-file=${resolve(root, 'apps/apollo/bootstrap.php')}`, '--level=5', '--no-progress', '--memory-limit=512M'], { env }));
  console.log('Apollo safe producer quality verified');
} else if (mode === 'integration') {
  const name = `apollo-observation-${randomUUID()}`;
  const password = randomBytes(24).toString('hex');
  const markerFile = resolve(core, '.env.testing');
  const marker = `# Disposable observation integration: ${name}\n`;
  const integrationEnv = { ...env, POSTGRES_PASSWORD: password, DB_PASSWORD: password, DB_CONNECTION: 'pgsql',
    DB_HOST: '127.0.0.1', DB_USERNAME: 'postgres', DB_DATABASE: 'apollo_observation_test',
    APOLLO_TEST_CONTAINER: name, QUEUE_CONNECTION: 'database', CACHE_STORE: 'database',
    APOLLO_DIAGNOSTIC_SENTINEL: `synthetic-private-${randomUUID()}@example.invalid /reset#token=synthetic-private-value` };
  let started = false;
  let created = false;
  let stage = 'owned-marker';
  try {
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
    stage = 'http-worker-fixture';
    await checkSafeProducers(integrationEnv);
    console.log('Apollo safe producer integration verified');
  } catch (error) {
    // Do not relay exception output from a diagnostic leakage test.
    const observed = typeof error.actual === 'number' ? `; observed=${error.actual}` : '';
    const expected = typeof error.expected === 'number' ? `; expected=${error.expected}` : '';
    const fixtureLine = /Observation fixture failed at line (\d+)/.exec(error.stderr ?? '')?.[1];
    throw new Error(`Safe producer integration failed at ${error.observationStage ?? stage}${observed}${expected}${fixtureLine ? `; fixture-line=${fixtureLine}` : ''}.`);
  } finally {
    try { if (started) run('docker', ['stop', name]); }
    finally { if (created && readFileSync(markerFile, 'utf8') === marker) unlinkSync(markerFile); }
  }
} else throw new Error('Usage: node scripts/verify-observability.mjs unit|quality|integration');
