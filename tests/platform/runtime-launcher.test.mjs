import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { php, pin, root } from '../../scripts/core/runtime.mjs';
import { prepareDeployment, runDeploymentCommand, twoAccountProfileEnabled } from '../../scripts/platform/runtime-launcher.mjs';
import { prepareCustodyControl } from '../../scripts/platform/systemd-client.mjs';

function fixture(t, secure = true) {
  const parent = realpathSync(tmpdir());
  const root = mkdtempSync(join(parent, 'apollo-runtime-unit-'));
  t.after(() => {
    assert.equal(dirname(realpathSync(root)), parent);
    assert.equal(realpathSync(root), root);
    rmSync(root, { recursive: true });
  });
  for (const part of ['environment', 'storage', 'cache']) mkdirSync(join(root, part));
  writeFileSync(join(root, 'environment', '.env.apollo'), 'SYNTHETIC-UNREADABLE-ENVIRONMENT');
  const descriptor = { schema_version: 1, operator_id: 'operator-a',
    installation_id: 'f765b0ed-95fb-4f50-a76a-431bd5a4a12e', environment: 'local',
    release_sha: 'a'.repeat(40), core_revision: pin, runtime_root: root, database_name: 'apollo_a',
    trusted_origin: secure ? 'https://a.example.invalid' : 'http://127.0.0.1:8080',
    cookie_name: 'apollo_a', key_reference: 'keyref:operator-a/app-v1' };
  const file = join(root, 'deployment.json'); writeFileSync(file, JSON.stringify(descriptor));
  return { file, root, descriptor };
}

function privateFailure(operation) {
  assert.throws(operation, error => error.name === 'DeploymentRuntimeError' &&
    error.code === 'runtime_invalid' && error.message === 'Deployment runtime is invalid.' &&
    error.stack === undefined && error.cause === undefined);
}

test('copies only OS data properties and derives immutable runtime settings without reading private environment values', t => {
  const f = fixture(t);
  const input = { PATH: 'synthetic-toolchain', APP_KEY: 'SYNTHETIC-HOST-KEY', DB_URL: 'SYNTHETIC-DB-URL',
    APP_CONFIG_CACHE: 'SYNTHETIC-FOREIGN-CACHE', NODE_OPTIONS: '--inspect', PHP_INI_SCAN_DIR: 'foreign' };
  let calls = 0;
  Object.defineProperty(input, 'DB_PASSWORD', { get() { calls++; throw new Error('SYNTHETIC-SECRET'); } });
  const result = prepareDeployment(f.file, input);
  assert.equal(calls, 0);
  assert.ok(Object.isFrozen(result) && Object.isFrozen(result.environment));
  const e = result.environment;
  assert.equal(e.PATH, input.PATH);
  assert.equal(e.APP_KEY, undefined);
  assert.equal(e.DB_URL, undefined);
  assert.equal(e.DB_PASSWORD, undefined);
  assert.equal(e.NODE_OPTIONS, undefined);
  assert.equal(e.PHP_INI_SCAN_DIR, undefined);
  assert.deepEqual(JSON.parse(e.APOLLO_RUNTIME_CONTEXT), f.descriptor);
  assert.equal(e.APP_CONFIG_CACHE, join(f.root, 'cache', 'config.php'));
  assert.equal(e.APP_PACKAGES_CACHE, join(f.root, 'cache', 'packages.php'));
  assert.equal(e.APP_SERVICES_CACHE, join(f.root, 'cache', 'services.php'));
  assert.equal(e.APP_ROUTES_CACHE, join(f.root, 'cache', 'routes-v7.php'));
  assert.equal(e.APP_EVENTS_CACHE, join(f.root, 'cache', 'events.php'));
  assert.equal(e.LARAVEL_STORAGE_PATH, join(f.root, 'storage'));
  assert.equal(e.DB_DATABASE, 'apollo_a');
  assert.equal(e.SESSION_COOKIE, 'apollo_a');
  assert.equal(e.SESSION_SECURE_COOKIE, 'true');
  assert.equal(e.SESSION_HTTP_ONLY, 'true');
  assert.equal(e.APP_DEBUG, 'false');
  assert.equal(e.CACHE_STORE, 'database');
  assert.equal(e.APOLLO_IDENTITY_BOOTSTRAP, 'false');
  assert.doesNotMatch(JSON.stringify(result), /SYNTHETIC-HOST|SYNTHETIC-DB|SYNTHETIC-FOREIGN|SYNTHETIC-UNREADABLE/);
});

test('rejects toolchain accessors/duplicates, malformed descriptors and unsupported commands with constant errors', t => {
  const f = fixture(t);
  const accessor = {}; Object.defineProperty(accessor, 'PATH', { get() { throw new Error('private'); } });
  privateFailure(() => prepareDeployment(f.file, accessor));
  privateFailure(() => prepareDeployment(f.file, { PATH: 'one', Path: 'two' }));
  privateFailure(() => prepareDeployment(f.file, { PATH: 4 }));
  privateFailure(() => prepareDeployment('SYNTHETIC-PRIVATE-PATH', {}));
  for (const command of ['migrate:fresh', '--env=production', 'config:clear;other',
    'apollo:observe --other', 'apollo:observe --evaluate --no-interaction', 'apollo:observe;other', '', undefined]) {
    privateFailure(() => runDeploymentCommand(f.file, command, {}));
  }
});

test('allows nonsecure cookies only for the validated local HTTP profile', t => {
  const f = fixture(t, false);
  const result = prepareDeployment(f.file, {});
  assert.equal(result.environment.SESSION_SECURE_COOKIE, 'false');
  assert.equal(result.environment.APP_URL, 'http://127.0.0.1:8080');
});

test('prepareCustodyControl stays closed for non-custody or disabled profiles', t => {
  const f = fixture(t);
  const expectedCode = twoAccountProfileEnabled() ? 'unit_invalid' : 'runtime_invalid';
  assert.throws(() => prepareCustodyControl(f.file), { code: expectedCode });
});

test('RuntimeBootstrap::containsPath stays byte-safe across malformed UTF-8 bytes', () => {
  const bootstrap = join(root, 'modules/Apollo/Platform/src/Runtime/RuntimeBootstrap.php');
  const probe = spawnSync(php, ['-r', `
    require ${JSON.stringify(bootstrap)};
    use Apollo\\Platform\\Runtime\\RuntimeBootstrap;
    if (RuntimeBootstrap::containsPath("runtime /var/lib/apollo/site-runtime/file.php", "/var/lib/apollo/site")) exit(2);
    if (RuntimeBootstrap::containsPath("runtime /var/lib/apollo/site-runtime/file.php ".chr(255), "/var/lib/apollo/site")) exit(3);
    if (! RuntimeBootstrap::containsPath("cache /var/lib/apollo/site/build/file.php", "/var/lib/apollo/site")) exit(4);
    if (! RuntimeBootstrap::containsPath("cache /var/lib/apollo/site/build/file.php ".chr(255), "/var/lib/apollo/site")) exit(5);
    if (! RuntimeBootstrap::containsPath("cache /var/lib/apollo/site".chr(255), "/var/lib/apollo/site")) exit(6);
  `], { encoding: 'utf8' });
  assert.ifError(probe.error);
  assert.equal(probe.status, 0, probe.stderr);
});
