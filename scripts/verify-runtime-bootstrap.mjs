import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync,
  symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { waitForPostgres } from './core/postgres.mjs';
import { assertCheckout, assertCoreComposition, core, php, pin, root, run } from './core/runtime.mjs';
import { prepareDeployment, runDeploymentCommand } from './platform/runtime-launcher.mjs';

assertCheckout(); assertCoreComposition();
const parent = realpathSync(tmpdir());
const owned = mkdtempSync(join(parent, 'apollo-runtime-integration-'));
const sentinel = `SYNTHETIC-PRIVATE-${randomUUID()}`;
const hash = value => createHash('sha256').update(value).digest('hex');
const protectedPaths = ['.env', '.env.testing', 'bootstrap/cache/config.php', 'bootstrap/cache/packages.php',
  'bootstrap/cache/services.php', 'bootstrap/cache/routes-v7.php', 'bootstrap/cache/events.php'];
const before = protectedPaths.map(path => existsSync(join(core, path)) ? hash(readFileSync(join(core, path))) : null);
const containers = [];

async function fixture(operator, environment = 'local') {
  const runtime = join(owned, operator);
  for (const part of ['environment', 'cache', 'storage/app/private', 'storage/app/public',
    'storage/framework/cache/data', 'storage/framework/sessions', 'storage/framework/views', 'storage/logs']) {
    mkdirSync(join(runtime, part), { recursive: true });
  }
  const key = `base64:${randomBytes(32).toString('base64')}`;
  // Upstream plugin discovery checks PostgreSQL during provider boot. Supply
  // only an owned disposable database, never the developer's localhost:5432.
  const database = operator.replaceAll('-', '_');
  const container = `apollo-runtime-${randomUUID()}`;
  const password = `${sentinel}-${operator}`;
  run('docker', ['run', '--detach', '--rm', '--name', container,
    '--label', 'app=apollo-runtime-test', '-e', 'POSTGRES_PASSWORD',
    '-e', `POSTGRES_DB=${database}`, '-p', '127.0.0.1::5432', 'postgres:16'], {
    env: { ...process.env, POSTGRES_PASSWORD: password },
  });
  containers.push(container);
  await waitForPostgres(run, container, database);
  const endpoint = run('docker', ['port', container, '5432/tcp']);
  assert.match(endpoint, /^127\.0\.0\.1:\d+$/);
  const environmentFile = join(runtime, 'environment', '.env.apollo');
  const sslmode = environment === 'local' ? 'prefer' : 'disable';
  const text = `APP_KEY=${key}\nDB_HOST=127.0.0.1\nDB_PORT=${endpoint.split(':')[1]}\nDB_USERNAME=postgres\nDB_PASSWORD=${password}\nDB_SSLMODE=${sslmode}\n`;
  writeFileSync(environmentFile, text, { mode: 0o600 });
  const descriptorFile = join(runtime, 'deployment.json');
  const descriptor = { schema_version: 1, operator_id: operator, installation_id: randomUUID(), environment,
    release_sha: 'a'.repeat(40), core_revision: pin, runtime_root: runtime,
    database_name: database, trusted_origin: `https://${operator}.example.invalid`,
    cookie_name: operator.replaceAll('-', '_'), key_reference: `keyref:${operator}/app-v1` };
  writeFileSync(descriptorFile, JSON.stringify(descriptor));
  return { runtime, descriptorFile, descriptor, environmentFile, key, text, sslmode };
}

function probe(fixture, command = 'inspect', override = {}) {
  const { environment } = prepareDeployment(fixture.descriptorFile);
  const child = spawnSync(php, ['-d', 'display_errors=0', '-d', 'log_errors=0',
    join(root, 'tests/core/runtime-bootstrap.php'), command], {
    cwd: root, env: { ...environment, APOLLO_RUNTIME_TEST_ENABLED: '1', ...override },
    encoding: 'utf8', timeout: 30_000, windowsHide: true, maxBuffer: 64 * 1024,
  });
  assert.equal(child.error, undefined);
  assert.equal(child.signal, null);
  assert.ok(!`${child.stdout}${child.stderr}`.includes(sentinel), 'Probe must not disclose its synthetic credential');
  assert.ok(!`${child.stdout}${child.stderr}`.includes(fixture.key), 'Probe must not disclose its synthetic key');
  return child;
}

function inspect(fixture, cached) {
  const child = probe(fixture);
  assert.equal(child.status, 0, `Expected runtime inspect success, got ${child.status}`);
  assert.equal(child.stderr, '');
  const result = JSON.parse(child.stdout);
  assert.equal(result.operator, fixture.descriptor.operator_id);
  assert.equal(result.database, fixture.descriptor.database_name);
  assert.equal(result.environment, fixture.descriptor.environment);
  assert.equal(result.cookie, fixture.descriptor.cookie_name);
  assert.equal(result.cached, cached);
  assert.equal(result.key_fingerprint, hash(fixture.key));
  assert.equal(result.sslmode, fixture.sslmode);
  for (const [field, part] of Object.entries({ environment_file: 'environment/.env.apollo', storage: 'storage',
    config_cache: 'cache/config.php', packages_cache: 'cache/packages.php', services_cache: 'cache/services.php',
    routes_cache: 'cache/routes-v7.php', events_cache: 'cache/events.php', file_cache: 'storage/framework/cache/data',
    compiled_views: 'storage/framework/views', private_files: 'storage/app/private' })) {
    assert.equal(resolve(result[field]), join(fixture.runtime, part), `Dedicated ${field} must match its owned layout`);
  }
  return result;
}

function denied(fixture, override = {}) {
  const result = probe(fixture, 'inspect', override);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr, 'Synthetic runtime probe unavailable.\n');
}

try {
  const a = await fixture('operator-a'); const b = await fixture('operator-b', 'staging');
  const first = inspect(a, false); const second = inspect(b, false);
  assert.notEqual(first.key_fingerprint, second.key_fingerprint);
  for (const item of [a, b]) {
    runDeploymentCommand(item.descriptorFile, 'apollo:about');
    runDeploymentCommand(item.descriptorFile, 'config:cache');
    assert.ok(existsSync(join(item.runtime, 'cache/config.php')));
    inspect(item, true);
  }
  assert.equal(probe(a, 'write-cache').status, 0);
  assert.equal(JSON.parse(probe(a, 'read-cache').stdout).cache_value, 'operator-a');
  assert.equal(JSON.parse(probe(b, 'read-cache').stdout).cache_value, null);

  copyFileSync(join(a.runtime, 'cache/config.php'), join(b.runtime, 'cache/config.php'));
  denied(b);
  runDeploymentCommand(b.descriptorFile, 'config:clear'); inspect(b, false);
  runDeploymentCommand(b.descriptorFile, 'config:clear'); inspect(b, false);
  for (const command of ['tamper-key', 'tamper-path', 'tamper-key-history', 'tamper-driver', 'tamper-sslmode']) {
    assert.equal(probe(b, command).status, 0);
    denied(b);
    runDeploymentCommand(b.descriptorFile, 'config:clear'); inspect(b, false);
  }
  runDeploymentCommand(b.descriptorFile, 'config:cache');
  writeFileSync(b.environmentFile, b.text.replace(b.key, `base64:${randomBytes(32).toString('base64')}`));
  denied(b);
  writeFileSync(b.environmentFile, b.text); inspect(b, true);
  runDeploymentCommand(b.descriptorFile, 'config:clear');
  for (const override of [{ APP_DEBUG: 'true' }, { DB_DATABASE: 'foreign_db' }, { SESSION_COOKIE: 'foreign_cookie' },
    { APP_CONFIG_CACHE: join(a.runtime, 'cache/config.php') }]) denied(b, override);

  // Alternate filenames are deliberately ignored by the dedicated fixed loader.
  writeFileSync(join(b.runtime, 'environment', '.env.apollo.staging'), `APP_KEY=${sentinel}\n`);
  inspect(b, false);
  for (const invalid of [`${b.text}DB_URL=${sentinel}\n`, `APP_KEY="${sentinel}\n`, 'x'.repeat(65537)]) {
    writeFileSync(b.environmentFile, invalid); denied(b);
  }
  writeFileSync(b.environmentFile, b.text); inspect(b, false);

  const link = join(b.runtime, 'cache/config.php');
  symlinkSync(a.runtime, link, process.platform === 'win32' ? 'junction' : 'dir');
  try {
    denied(b);
    assert.throws(() => runDeploymentCommand(b.descriptorFile, 'config:clear'));
    assert.equal(realpathSync(link), realpathSync(a.runtime));
  } finally { assert.ok(lstatSync(link).isSymbolicLink()); unlinkSync(link); }
  inspect(a, true); inspect(b, false);
  assert.equal(readFileSync(a.environmentFile, 'utf8'), a.text);
  assert.equal(readFileSync(b.environmentFile, 'utf8'), b.text);
  for (const [index, path] of protectedPaths.entries()) {
    const current = existsSync(join(core, path)) ? hash(readFileSync(join(core, path))) : null;
    assert.equal(current, before[index], `Upstream protected file changed: ${path}`);
  }
  assertCoreComposition();
  console.log('Apollo dedicated runtime bootstrap verified');
} finally {
  try {
    let cleanupFailed = false;
    for (const container of containers) {
      try { run('docker', ['stop', container]); }
      catch { cleanupFailed = true; }
    }
    assert.equal(cleanupFailed, false, 'Disposable PostgreSQL cleanup failed');
  } finally {
    assert.equal(dirname(owned), parent);
    assert.equal(realpathSync(owned), owned);
    assert.ok(!lstatSync(owned).isSymbolicLink());
    assert.ok(owned.startsWith(join(parent, 'apollo-runtime-integration-')));
    rmSync(owned, { recursive: true });
  }
}
