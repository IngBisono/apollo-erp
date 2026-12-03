import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { waitForPostgres } from '../../../scripts/core/postgres.mjs';
import { pin, root, run } from '../../../scripts/core/runtime.mjs';

export function lifecycleSql(container, adminPassword) {
  return (input, database = 'apollo_lifecycle') => {
    try {
      return run('docker', ['exec', '--interactive', '-e', 'PGPASSWORD', container, 'psql', '--no-psqlrc',
        '--host=127.0.0.1', '--username=postgres', `--dbname=${database}`, '--set=ON_ERROR_STOP=1',
        '--tuples-only', '--no-align'], { input, env: { ...process.env, PGPASSWORD: adminPassword }, timeout: 15000 });
    } catch { throw new Error('Synthetic lifecycle control failed.'); }
  };
}

export async function lifecycleFixture(owned, origin, {
  operatorId = 'operator-lifecycle', database = 'apollo_lifecycle',
  role = 'lifecycle_runtime', cookieName = 'apollo_lifecycle',
} = {}) {
  assert.match(operatorId, /^[a-z][a-z0-9-]{2,40}$/);
  for (const identifier of [database, role, cookieName]) assert.match(identifier, /^[a-z][a-z0-9_]{2,40}$/);
  const container = `apollo-lifecycle-${randomUUID()}`;
  const adminPassword = randomBytes(32).toString('hex');
  let started = false;
  const adminSql = lifecycleSql(container, adminPassword);
  const sql = (input, target = database) => adminSql(input, target);
  const close = () => {
    if (started) {
      const labels = JSON.parse(run('docker', ['inspect', '--format={{json .Config.Labels}}', container]));
      assert.equal(labels.app, 'apollo-lifecycle-test');
      assert.equal(labels['apollo.operator'], operatorId);
      run('docker', ['stop', container]); started = false;
    }
  };
  try {
    run('docker', ['run', '--detach', '--rm', '--name', container, '--label', 'app=apollo-lifecycle-test', '--label', `apollo.operator=${operatorId}`,
      '-e', 'POSTGRES_PASSWORD', '-p', '127.0.0.1::5432', 'postgres:16'], {
      env: { ...process.env, POSTGRES_PASSWORD: adminPassword },
    });
    started = true; await waitForPostgres(run, container, 'postgres');
    const endpoint = run('docker', ['port', container, '5432/tcp']);
    assert.match(endpoint, /^127\.0\.0\.1:\d+$/);
    const port = Number(endpoint.split(':')[1]);
    const runtime = join(owned, 'runtime');
    for (const part of ['environment', 'cache', 'storage/app/private', 'storage/app/public',
      'storage/framework/cache/data', 'storage/framework/sessions', 'storage/framework/views', 'storage/logs']) {
      mkdirSync(join(runtime, part), { recursive: true, mode: 0o700 });
    }
    const descriptor = { schema_version: 1, operator_id: operatorId, installation_id: randomUUID(),
      environment: 'preview', release_sha: run('git', ['rev-parse', 'HEAD'], { cwd: root }), core_revision: pin,
      runtime_root: runtime, database_name: database, trusted_origin: origin,
      cookie_name: cookieName, key_reference: `keyref:${operatorId}/app-v1` };
    const runtimePassword = randomBytes(32).toString('hex');
    sql(`CREATE DATABASE ${database}; CREATE ROLE ${role} LOGIN PASSWORD '${runtimePassword}'
      NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
      REVOKE CONNECT ON DATABASE postgres, template1 FROM PUBLIC;`, 'postgres');
    const binding = readFileSync(join(root, 'modules/Apollo/Platform/database/installation-binding.sql'), 'utf8');
    run('docker', ['exec', '--interactive', '-e', 'PGPASSWORD', container, 'psql', '--no-psqlrc',
      '--host=127.0.0.1', '--username=postgres', `--dbname=${database}`, '--set=ON_ERROR_STOP=1',
      `--set=database_name=${database}`, `--set=operator_id=${operatorId}`,
      `--set=installation_id=${descriptor.installation_id}`, `--set=runtime_role=${role}`], {
      input: `BEGIN;\n${binding}\nCOMMIT;`, env: { ...process.env, PGPASSWORD: adminPassword }, timeout: 15000,
    });
    const key = `base64:${randomBytes(32).toString('base64')}`;
    writeFileSync(join(runtime, 'environment/.env.apollo'), `APP_KEY=${key}\nDB_HOST=127.0.0.1\nDB_PORT=${port}\nDB_USERNAME=${role}\nDB_PASSWORD=${runtimePassword}\nDB_SSLMODE=disable\n`, { mode: 0o600 });
    const descriptorFile = join(runtime, 'deployment.json');
    writeFileSync(descriptorFile, JSON.stringify(descriptor), { mode: 0o600 });
    const controlFile = join(owned, 'control.json');
    writeFileSync(controlFile, JSON.stringify({ host: '127.0.0.1', port, username: 'postgres', password: adminPassword, sslmode: 'disable' }), { mode: 0o600 });
    return { container, runtime, descriptor, descriptorFile, controlFile, sql, close,
      runtimeCredentials: { port, role, password: runtimePassword }, secrets: [key, runtimePassword, adminPassword] };
  } catch (error) { close(); throw error; }
}
