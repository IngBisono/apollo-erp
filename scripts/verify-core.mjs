import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { verifyFilamentAssetHttp, verifyFilamentAssets } from './core/filament-assets.mjs';
import { assertNoOpenSpoutReader, assertOnlyAdmittedAdvisory } from './core/openspout-exception.mjs';
import { waitForPostgres } from './core/postgres.mjs';
import { assetPatch, assertCheckout, assertCoreComposition, composer, core, patch, php, root, run } from './core/runtime.mjs';

const mode = process.argv[2];
assertCheckout();

function phpFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = resolve(directory, entry.name);
    return entry.isDirectory() ? phpFiles(path) : (/\.php$/.test(path) || entry.name === 'artisan' ? [path] : []);
  });
}

if (mode === 'integrity') {
  assertCoreComposition();
  run('git', ['apply', '--reverse', '--check', patch, assetPatch], { rejectStderr: true });
  const lock = JSON.parse(readFileSync(resolve(core, 'composer.lock'), 'utf8'));
  const installed = JSON.parse(readFileSync(resolve(core, 'vendor/composer/installed.json'), 'utf8'));
  assert.equal(installed.packages.length, lock.packages.length + lock['packages-dev'].length,
    'Unexpected packages in the installed dependency graph');
  for (const entry of [...lock.packages, ...lock['packages-dev']]) {
    assert.ok(installed.packages.some(p => p.name === entry.name && p.version === entry.version),
      `Installed package diverges: ${entry.name}`);
  }
  verifyFilamentAssets();
  assertNoOpenSpoutReader([resolve(root, 'modules'), resolve(root, 'apps/apollo'), resolve(core, 'plugins')]);
  console.log('Apollo core integrity verified');
} else if (mode === 'assets') {
  await verifyFilamentAssetHttp(verifyFilamentAssets());
} else if (mode === 'quality') {
  const paths = ['apps/apollo', 'modules/Apollo/Platform', 'tests/core'].map(path => resolve(root, path));
  for (const file of paths.flatMap(phpFiles)) run(php, ['-l', file]);
  console.log(run(php, ['vendor/bin/pint', '--test', ...paths]));
  console.log(run(php, ['vendor/bin/phpstan', 'analyse', resolve(root, 'modules/Apollo/Platform/src'),
    `--autoload-file=${resolve(root, 'apps/apollo/bootstrap.php')}`, '--level=5', '--no-progress', '--memory-limit=512M']));
  const result = JSON.parse(run(php, [resolve(root, 'apps/apollo/artisan'), 'apollo:about']));
  assert.deepEqual(result, {
    application: 'Apollo', locale: 'es', business_timezone: 'America/Santo_Domingo', storage_timezone: 'UTC',
  });
  console.log(run(php, [resolve(root, 'tests/core/api-failures.php')]));
  console.log('Apollo core quality verified');
} else if (mode === 'audit') {
  let status = 0;
  let stdout;
  try {
    stdout = composer(['audit', '--locked', '--format=json', '--no-interaction']);
  } catch (error) {
    // Composer exits non-zero when it reports advisories; a timeout or a missing binary has no status.
    if (typeof error.status !== 'number') throw error;
    ({ status, stdout } = error);
    console.error(error.stderr);
  }
  const lock = JSON.parse(readFileSync(resolve(core, 'composer.lock'), 'utf8'));
  console.log(assertOnlyAdmittedAdvisory({ status, stdout, lock }));
  console.log('Apollo core dependencies verified');
} else if (mode === 'integration') {
  // Upstream uses migrate:fresh. Never accept external DB coordinates for this runner.
  for (const file of ['bootstrap/cache/config.php', 'bootstrap/cache/routes-v7.php']) {
    assert.ok(!existsSync(resolve(core, file)), `Remove the generated ${file} before isolated tests`);
  }
  await verifyFilamentAssetHttp(verifyFilamentAssets());
  const name = `apollo-test-${randomUUID()}`;
  const environmentFile = resolve(core, '.env.testing');
  const environmentContents = `# Disposable Apollo test environment: ${name}\n`;
  const password = randomBytes(24).toString('hex');
  const env = {
    ...process.env,
    POSTGRES_PASSWORD: password, APP_ENV: 'testing', APP_DEBUG: 'false',
    APP_CONFIG_CACHE: resolve(core, 'bootstrap/cache/config.php'),
    APP_KEY: `base64:${randomBytes(32).toString('base64')}`,
    DB_CONNECTION: 'pgsql', DB_HOST: '127.0.0.1', DB_DATABASE: 'apollo_test',
    DB_USERNAME: 'postgres', DB_PASSWORD: password, DB_URL: '', DATABASE_URL: '',
    CACHE_STORE: 'array', SESSION_DRIVER: 'array', QUEUE_CONNECTION: 'sync', MAIL_MAILER: 'array',
    TEST_TOKEN: '', APOLLO_TEST_CONTAINER: name,
  };
  let started = false;
  let environmentCreated = false;
  try {
    // Dotenv's suppressed missing-file warning is reported by Pest. Never replace a developer's file.
    writeFileSync(environmentFile, environmentContents, { flag: 'wx' });
    environmentCreated = true;
    run('docker', ['run', '--detach', '--rm', '--name', name,
      '--label', 'app=apollo-foundation-test', '-e', 'POSTGRES_PASSWORD',
      '-e', 'POSTGRES_DB=apollo_test', '-p', '127.0.0.1::5432', 'postgres:16'], { env });
    started = true;
    const port = run('docker', ['port', name, '5432/tcp']);
    assert.match(port, /^127\.0\.0\.1:\d+$/);
    env.DB_PORT = port.split(':')[1];
    await waitForPostgres(run, name, 'apollo_test');
    const version = run('docker', ['exec', name, 'psql', '-U', 'postgres', '-d', 'apollo_test',
      '-Atc', 'SHOW server_version_num']);
    assert.equal(Math.floor(Number(version) / 10000), 16);
    const selected = [
      'plugins/webkul/partners/tests/Feature/API/V1/PartnerTest.php',
      'plugins/webkul/support/tests/Feature/Workflows/CompanyIsolationTest.php',
      'plugins/webkul/accounts/tests/Feature/Workflows',
    ];
    const output = run(php, ['-d', 'memory_limit=512M', 'vendor/bin/pest', '--colors=never', '--display-all-issues',
      '--fail-on-all-issues', '--fail-on-empty-test-suite', ...selected], { env, timeout: 600_000 });
    console.log(output.replaceAll(password, '[redacted]'));
    console.log(run(php, [resolve(root, 'tests/core/integration.php')], {
      env: { ...env, APP_TIMEZONE: 'Pacific/Auckland', APP_LOCALE: 'en' },
    }));
  } catch (error) {
    // SQL exception messages may include connection information; redact the ephemeral password.
    const output = `${error.stdout ?? ''}\n${error.stderr ?? ''}\n${error.message}`;
    throw new Error(output.replaceAll(password, '[redacted]'));
  } finally {
    try {
      if (started) run('docker', ['stop', name]);
    } finally {
      if (environmentCreated && readFileSync(environmentFile, 'utf8') === environmentContents) {
        unlinkSync(environmentFile);
      }
    }
  }
  console.log('Apollo core integration verified');
} else {
  throw new Error('Usage: node scripts/verify-core.mjs integrity|assets|quality|audit|integration');
}
