import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync,
  symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { assertCheckout, assertCoreComposition, core, php, pin, root } from './core/runtime.mjs';
import { createBindingCluster, provisionBinding } from './platform/database-binding-fixture.mjs';
import { prepareDeployment, runDeploymentCommand } from './platform/runtime-launcher.mjs';

assertCheckout(); assertCoreComposition();
const parent = realpathSync(tmpdir());
const owned = mkdtempSync(join(parent, 'apollo-runtime-integration-'));
const sentinel = `SYNTHETIC-PRIVATE-${randomUUID()}`;
const hash = value => createHash('sha256').update(value).digest('hex');
const protectedPaths = ['.env', '.env.testing', 'bootstrap/cache/config.php', 'bootstrap/cache/packages.php',
  'bootstrap/cache/services.php', 'bootstrap/cache/routes-v7.php', 'bootstrap/cache/events.php'];
const before = protectedPaths.map(path => existsSync(join(core, path)) ? hash(readFileSync(join(core, path))) : null);
let cluster;

async function fixture(operator, environment = 'local') {
  const runtime = join(owned, operator);
  for (const part of ['environment', 'cache', 'storage/app/private', 'storage/app/public',
    'storage/framework/cache/data', 'storage/framework/sessions', 'storage/framework/views', 'storage/logs']) {
    mkdirSync(join(runtime, part), { recursive: true });
  }
  const key = `base64:${randomBytes(32).toString('base64')}`;
  // One owned cluster, separate databases and limited roles. The administrative
  // secret never enters the PHP environment and no binding is created by boot.
  const database = operator.replaceAll('-', '_');
  const environmentFile = join(runtime, 'environment', '.env.apollo');
  const sslmode = environment === 'local' ? 'prefer' : 'disable';
  const descriptorFile = join(runtime, 'deployment.json');
  const descriptor = { schema_version: 1, operator_id: operator, installation_id: randomUUID(), environment,
    release_sha: 'a'.repeat(40), core_revision: pin, runtime_root: runtime,
    database_name: database, trusted_origin: `https://${operator}.example.invalid`,
    cookie_name: operator.replaceAll('-', '_'), key_reference: `keyref:${operator}/app-v1` };
  const { role, password } = provisionBinding(cluster, descriptor, { bind: operator !== 'operator-unbound' });
  // Dedicated shared cache persists only inside this operator's owned database.
  cluster.sql(database, `CREATE TABLE public.cache (key varchar(255) PRIMARY KEY, value text NOT NULL, expiration integer NOT NULL);
    CREATE TABLE public.cache_locks (key varchar(255) PRIMARY KEY, owner varchar(255) NOT NULL, expiration integer NOT NULL);
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.cache, public.cache_locks TO ${role};`);
  const text = `APP_KEY=${key}\nDB_HOST=127.0.0.1\nDB_PORT=${cluster.port}\nDB_USERNAME=${role}\nDB_PASSWORD=${password}\nDB_SSLMODE=${sslmode}\n`;
  writeFileSync(environmentFile, text, { mode: 0o600 });
  writeFileSync(descriptorFile, JSON.stringify(descriptor));
  return { runtime, descriptorFile, descriptor, environmentFile, key, text, sslmode, role, password };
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
  assert.ok(!`${child.stdout}${child.stderr}`.includes(fixture.password), 'Probe must not disclose its database credential');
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
  assert.equal(result.cache_driver, 'database');
  assert.ok(result.cache_connection === null || result.cache_connection === 'pgsql');
  assert.equal(result.cache_table, 'cache');
  assert.equal(result.cache_lock_table, 'cache_locks');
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
  cluster = await createBindingCluster();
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
  for (const command of ['tamper-key', 'tamper-path', 'tamper-key-history', 'tamper-driver', 'tamper-sslmode',
    'tamper-read-connection', 'tamper-direct-connection']) {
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

  denied(await fixture('operator-unbound'));
  for (const changes of [{ operator_id: 'operator-foreign' }, { installation_id: randomUUID() },
    { database_name: a.descriptor.database_name }]) {
    writeFileSync(b.descriptorFile, JSON.stringify({ ...b.descriptor, ...changes }));
    denied(b);
  }
  // B credentials on B's DB still cannot certify a descriptor claiming A's operator.
  writeFileSync(b.descriptorFile, JSON.stringify({ ...b.descriptor, operator_id: a.descriptor.operator_id }));
  denied(b);
  writeFileSync(b.descriptorFile, JSON.stringify(b.descriptor));
  inspect(b, false);
  for (const attribute of ['SUPERUSER', 'CREATEDB', 'CREATEROLE', 'REPLICATION', 'BYPASSRLS']) {
    cluster.sql('postgres', `ALTER ROLE ${b.role} ${attribute};`);
    denied(b);
    cluster.sql('postgres', `ALTER ROLE ${b.role} NO${attribute};`);
    inspect(b, false);
  }
  cluster.sql('postgres', `GRANT pg_read_all_data TO ${b.role};`); denied(b);
  cluster.sql('postgres', `REVOKE pg_read_all_data FROM ${b.role};`); inspect(b, false);
  // Reproduce the incoming-membership leak: B can inherit A's direct grants.
  cluster.sql('postgres', `GRANT ${a.role} TO ${b.role};`);
  assert.equal(cluster.sql(a.descriptor.database_name, 'SELECT operator_id FROM apollo_platform.installation_binding;',
    { user: b.role, password: b.password }), a.descriptor.operator_id);
  denied(a);
  cluster.sql('postgres', `REVOKE ${a.role} FROM ${b.role};`); inspect(a, true);
  assert.throws(() => cluster.sql(a.descriptor.database_name, 'SELECT 1;', { user: b.role, password: b.password }),
    /Synthetic database control failed/);
  // A direct foreign CONNECT can drift after provisioning, without role membership.
  cluster.sql(a.descriptor.database_name, `GRANT CONNECT ON DATABASE ${a.descriptor.database_name} TO ${b.role};`);
  assert.equal(cluster.sql(a.descriptor.database_name, 'SELECT 1;', { user: b.role, password: b.password }), '1');
  denied(a);
  cluster.sql(a.descriptor.database_name, `REVOKE CONNECT ON DATABASE ${a.descriptor.database_name} FROM ${b.role};`);
  inspect(a, true);
  assert.throws(() => cluster.sql(a.descriptor.database_name, 'SELECT 1;', { user: b.role, password: b.password }),
    /Synthetic database control failed/);
  cluster.sql(a.descriptor.database_name, `GRANT CONNECT ON DATABASE ${a.descriptor.database_name} TO PUBLIC;`);
  assert.equal(cluster.sql(a.descriptor.database_name, 'SELECT 1;', { user: b.role, password: b.password }), '1');
  denied(a);
  cluster.sql(a.descriptor.database_name, `REVOKE CONNECT ON DATABASE ${a.descriptor.database_name} FROM PUBLIC;`);
  inspect(a, true);
  cluster.sql(a.descriptor.database_name, `GRANT CONNECT ON DATABASE ${a.descriptor.database_name} TO ${a.role} WITH GRANT OPTION;`);
  denied(a);
  cluster.sql(a.descriptor.database_name, `GRANT CONNECT ON DATABASE ${a.descriptor.database_name} TO ${b.role};`,
    { user: a.role, password: a.password });
  assert.equal(cluster.sql(a.descriptor.database_name, 'SELECT 1;', { user: b.role, password: b.password }), '1');
  cluster.sql(a.descriptor.database_name, `REVOKE GRANT OPTION FOR CONNECT ON DATABASE ${a.descriptor.database_name} FROM ${a.role} CASCADE;`);
  inspect(a, true);
  assert.throws(() => cluster.sql(a.descriptor.database_name, 'SELECT 1;', { user: b.role, password: b.password }),
    /Synthetic database control failed/);
  // The runtime must not have effective CONNECT on another operator's database.
  cluster.sql(b.descriptor.database_name, `GRANT CONNECT ON DATABASE ${b.descriptor.database_name} TO ${a.role};
    GRANT USAGE ON SCHEMA apollo_platform TO ${a.role};
    GRANT SELECT ON apollo_platform.installation_binding TO ${a.role};`);
  assert.equal(cluster.sql(b.descriptor.database_name, 'SELECT operator_id FROM apollo_platform.installation_binding;',
    { user: a.role, password: a.password }), b.descriptor.operator_id);
  denied(a);
  cluster.sql(b.descriptor.database_name, `REVOKE CONNECT ON DATABASE ${b.descriptor.database_name} FROM ${a.role};
    REVOKE SELECT ON apollo_platform.installation_binding FROM ${a.role};
    REVOKE USAGE ON SCHEMA apollo_platform FROM ${a.role};`);
  inspect(a, true);
  assert.throws(() => cluster.sql(b.descriptor.database_name, 'SELECT 1;', { user: a.role, password: a.password }),
    /Synthetic database control failed/);
  cluster.sql('postgres', 'GRANT CONNECT ON DATABASE postgres TO PUBLIC;');
  assert.equal(cluster.sql('postgres', 'SELECT 1;', { user: a.role, password: a.password }), '1');
  denied(a);
  cluster.sql('postgres', 'REVOKE CONNECT ON DATABASE postgres FROM PUBLIC;');
  inspect(a, true);
  cluster.sql(b.descriptor.database_name, `GRANT TEMPORARY ON DATABASE ${b.descriptor.database_name} TO ${b.role};`);
  assert.equal(cluster.sql(b.descriptor.database_name, 'CREATE TEMPORARY TABLE synthetic_temp (id integer); SELECT 1;',
    { user: b.role, password: b.password }), 'CREATE TABLE\n1');
  denied(b);
  cluster.sql(b.descriptor.database_name, `REVOKE TEMPORARY ON DATABASE ${b.descriptor.database_name} FROM ${b.role};`);
  inspect(b, false);
  assert.throws(() => cluster.sql(b.descriptor.database_name, 'CREATE TEMPORARY TABLE synthetic_temp (id integer);',
    { user: b.role, password: b.password }), /Synthetic database control failed/);
  cluster.sql(b.descriptor.database_name, `GRANT UPDATE ON apollo_platform.installation_binding TO ${b.role};`); denied(b);
  cluster.sql(b.descriptor.database_name, `REVOKE UPDATE ON apollo_platform.installation_binding FROM ${b.role};`); inspect(b, false);
  cluster.sql(b.descriptor.database_name, `GRANT UPDATE (operator_id) ON apollo_platform.installation_binding TO ${b.role};`); denied(b);
  cluster.sql(b.descriptor.database_name, `REVOKE UPDATE (operator_id) ON apollo_platform.installation_binding FROM ${b.role};`); inspect(b, false);
  for (const object of ['SCHEMA public', 'SCHEMA apollo_platform', `DATABASE ${b.descriptor.database_name}`]) {
    cluster.sql(b.descriptor.database_name, `GRANT CREATE ON ${object} TO ${b.role};`); denied(b);
    cluster.sql(b.descriptor.database_name, `REVOKE CREATE ON ${object} FROM ${b.role};`); inspect(b, false);
  }
  runDeploymentCommand(b.descriptorFile, 'config:cache'); inspect(b, true);
  cluster.sql('postgres', `ALTER ROLE ${b.role} CREATEDB;`); denied(b);
  cluster.sql('postgres', `ALTER ROLE ${b.role} NOCREATEDB;`); inspect(b, true);
  // A stale config cache never bypasses a changed/missing persistent binding.
  cluster.sql(b.descriptor.database_name, `ALTER TABLE apollo_platform.installation_binding DISABLE TRIGGER immutable_installation_binding;
    UPDATE apollo_platform.installation_binding SET operator_id = 'operator-foreign';`);
  denied(b);
  cluster.sql(b.descriptor.database_name, `UPDATE apollo_platform.installation_binding SET operator_id = '${b.descriptor.operator_id}';
    ALTER TABLE apollo_platform.installation_binding ENABLE TRIGGER immutable_installation_binding;`);
  inspect(b, true);
  runDeploymentCommand(b.descriptorFile, 'config:clear'); inspect(b, false);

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
    cluster?.close();
  } finally {
    assert.equal(dirname(owned), parent);
    assert.equal(realpathSync(owned), owned);
    assert.ok(!lstatSync(owned).isSymbolicLink());
    assert.ok(owned.startsWith(join(parent, 'apollo-runtime-integration-')));
    rmSync(owned, { recursive: true });
  }
}
