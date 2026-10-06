import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { waitForPostgres } from './core/postgres.mjs';
import { assertCheckout, core, php, root, run } from './core/runtime.mjs';

const mode = process.argv[2];
const moduleRoot = resolve(root, 'modules/Apollo/Identity');
const testRoot = resolve(root, 'tests/identity');
function files(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = resolve(directory, entry.name);
    return entry.isDirectory() ? files(path) : [path];
  });
}
function independent(source) {
  assert.doesNotMatch(source, /Illuminate\\|Symfony\\|Webkul\\|Apollo\\Identity\\(?:Infrastructure|Interfaces)|\b(?:app|config|env|DB)\s*\(/);
}
function withCachedConfiguration(env, check = () => {}) {
  const relativePath = `bootstrap/cache/apollo-identity-${randomUUID()}.php`;
  const path = resolve(core, relativePath);
  assert.ok(!existsSync(path), 'Refuse an existing configuration cache');
  try {
    const cachedEnv = { ...env, APP_CONFIG_CACHE: relativePath, APOLLO_TEST_CACHED_CONFIG: '1' };
    run(php, [resolve(root, 'apps/apollo/artisan'), 'config:cache', '--no-interaction'], { env: cachedEnv });
    assert.ok(existsSync(path), 'Apollo configuration cache was not generated');
    delete cachedEnv.APOLLO_OPERATOR_ID;
    const output = run(php, [resolve(testRoot, 'configuration.php')], { env: cachedEnv });
    assert.match(output, /Apollo cached operator configuration verified/, `Cached bootstrap assertions failed: ${output}`);
    check(cachedEnv);
  } finally {
    // Exact random path owned by this run, never the developer's default cache.
    if (existsSync(path)) unlinkSync(path);
  }
}
assertCheckout();
if (mode === 'unit') {
  assert.throws(() => independent('use Webkul\\Security\\Models\\User;'));
  for (const folder of ['Domain', 'Application']) {
    for (const file of files(resolve(moduleRoot, 'src', folder))) independent(readFileSync(file, 'utf8'));
  }
  const output = run(php, [resolve(testRoot, 'unit.php')]);
  assert.match(output, /Apollo identity matrix verified:/);
  console.log(output);
  console.log('Apollo identity unit and architecture verified');
} else if (mode === 'quality') {
  const paths = [moduleRoot, testRoot];
  run(php, ['-l', resolve(root, 'apps/apollo/session-test-router.php')]);
  for (const file of paths.flatMap(files).filter(path => path.endsWith('.php'))) run(php, ['-l', file]);
  console.log(run(php, ['vendor/bin/pint', '--test', ...paths, resolve(root, 'apps/apollo/bootstrap.php'), resolve(root, 'apps/apollo/session-test-router.php')]));
  console.log(run(php, ['vendor/bin/phpstan', 'analyse', resolve(moduleRoot, 'src'),
    `--autoload-file=${resolve(root, 'apps/apollo/bootstrap.php')}`, '--level=5', '--no-progress', '--memory-limit=512M']));
  console.log('Apollo identity quality verified');
} else if (mode === 'configuration') {
  withCachedConfiguration({ ...process.env, APP_ENV: 'testing', APP_DEBUG: 'false',
    APP_KEY: `base64:${randomBytes(32).toString('base64')}`, APOLLO_OPERATOR_ID: 'operator-a',
    DB_CONNECTION: 'sqlite', DB_DATABASE: ':memory:', DB_URL: '', DATABASE_URL: '',
    CACHE_STORE: 'array', SESSION_DRIVER: 'array', QUEUE_CONNECTION: 'sync', MAIL_MAILER: 'array' });
  console.log('Apollo identity configuration verified');
} else if (mode === 'integration') {
  for (const file of ['bootstrap/cache/config.php', 'bootstrap/cache/routes-v7.php']) {
    assert.ok(!existsSync(resolve(core, file)), `Cached configuration not allowed: ${file}`);
  }
  const name = `apollo-identity-${randomUUID()}`;
  const password = randomBytes(24).toString('hex');
  const environmentFile = resolve(core, '.env.testing');
  const environmentContents = `# Disposable identity integration: ${name}\n`;
  const env = {
    ...process.env, POSTGRES_PASSWORD: password, DB_PASSWORD: password,
    APP_ENV: 'testing', APP_DEBUG: 'false', APP_KEY: `base64:${randomBytes(32).toString('base64')}`,
    APP_CONFIG_CACHE: resolve(core, 'bootstrap/cache/config.php'),
    DB_CONNECTION: 'pgsql', DB_HOST: '127.0.0.1', DB_DATABASE: 'apollo_identity_test',
    DB_USERNAME: 'postgres', DB_URL: '', DATABASE_URL: '', APOLLO_OPERATOR_ID: 'operator-a',
    CACHE_STORE: 'database', SESSION_DRIVER: 'database', QUEUE_CONNECTION: 'sync', MAIL_MAILER: 'array',
    APOLLO_TEST_CONTAINER: name,
  };
  let started = false;
  let environmentCreated = false;
  try {
    writeFileSync(environmentFile, environmentContents, { flag: 'wx' });
    environmentCreated = true;
    run('docker', ['run', '--detach', '--rm', '--name', name, '--label', 'app=apollo-identity-test',
      '-e', 'POSTGRES_PASSWORD', '-e', 'POSTGRES_DB=apollo_identity_test',
      '-p', '127.0.0.1::5432', 'postgres:16'], { env });
    started = true;
    const address = run('docker', ['port', name, '5432/tcp']);
    assert.match(address, /^127\.0\.0\.1:\d+$/);
    env.DB_PORT = address.split(':')[1];
    await waitForPostgres(run, name, 'apollo_identity_test');
    run(php, [resolve(root, 'apps/apollo/artisan'), 'migrate', '--force', '--no-interaction'], { env });
    const output = run(php, [resolve(testRoot, 'integration.php')], { env });
    assert.match(output, /Apollo identity PostgreSQL and HTTP permissions verified/,
      `PHP did not complete the integration assertions: ${output}`);
    console.log(output);
    // Use the actual Apollo command in another PHP process. The cached request
    // must work without an OS variable or dotenv providing the operator again.
    withCachedConfiguration(env, cachedEnv => {
      const cachedOutput = run(php, [resolve(testRoot, 'integration.php')], { env: cachedEnv });
      assert.match(cachedOutput, /Apollo identity PostgreSQL and HTTP permissions verified/,
        `Cached PHP did not complete the integration assertions: ${cachedOutput}`);
      console.log(cachedOutput);
    });
  } catch (error) {
    throw new Error(`${error.stdout ?? ''}\n${error.stderr ?? ''}\n${error.message}`.replaceAll(password, '[redacted]'));
  } finally {
    try {
      if (started) run('docker', ['stop', name]);
    } finally {
      if (environmentCreated && readFileSync(environmentFile, 'utf8') === environmentContents) unlinkSync(environmentFile);
    }
  }
  console.log('Apollo identity integration verified');
} else throw new Error('Usage: node scripts/verify-identity.mjs unit|quality|configuration|integration');
