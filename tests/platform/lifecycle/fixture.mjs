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

export async function lifecycleFixture(owned, origin) {
  const container = `apollo-lifecycle-${randomUUID()}`;
  const adminPassword = randomBytes(32).toString('hex');
  let started = false;
  const sql = lifecycleSql(container, adminPassword);
  const close = () => {
    if (started) {
      const labels = JSON.parse(run('docker', ['inspect', '--format={{json .Config.Labels}}', container]));
      assert.equal(labels.app, 'apollo-lifecycle-test');
      run('docker', ['stop', container]); started = false;
    }
  };
  try {
    run('docker', ['run', '--detach', '--rm', '--name', container, '--label', 'app=apollo-lifecycle-test',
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
    const descriptor = { schema_version: 1, operator_id: 'operator-lifecycle', installation_id: randomUUID(),
      environment: 'preview', release_sha: run('git', ['rev-parse', 'HEAD'], { cwd: root }), core_revision: pin,
      runtime_root: runtime, database_name: 'apollo_lifecycle', trusted_origin: origin,
      cookie_name: 'apollo_lifecycle', key_reference: 'keyref:operator-lifecycle/app-v1' };
    const runtimePassword = randomBytes(32).toString('hex');
    sql(`CREATE DATABASE apollo_lifecycle; CREATE ROLE lifecycle_runtime LOGIN PASSWORD '${runtimePassword}'
      NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
      REVOKE CONNECT ON DATABASE postgres, template1 FROM PUBLIC;`, 'postgres');
    const binding = readFileSync(join(root, 'modules/Apollo/Platform/database/installation-binding.sql'), 'utf8');
    run('docker', ['exec', '--interactive', '-e', 'PGPASSWORD', container, 'psql', '--no-psqlrc',
      '--host=127.0.0.1', '--username=postgres', '--dbname=apollo_lifecycle', '--set=ON_ERROR_STOP=1',
      '--set=database_name=apollo_lifecycle', '--set=operator_id=operator-lifecycle',
      `--set=installation_id=${descriptor.installation_id}`, '--set=runtime_role=lifecycle_runtime'], {
      input: `BEGIN;\n${binding}\nCOMMIT;`, env: { ...process.env, PGPASSWORD: adminPassword }, timeout: 15000,
    });
    const key = `base64:${randomBytes(32).toString('base64')}`;
    writeFileSync(join(runtime, 'environment/.env.apollo'), `APP_KEY=${key}\nDB_HOST=127.0.0.1\nDB_PORT=${port}\nDB_USERNAME=lifecycle_runtime\nDB_PASSWORD=${runtimePassword}\nDB_SSLMODE=disable\n`, { mode: 0o600 });
    const descriptorFile = join(runtime, 'deployment.json');
    writeFileSync(descriptorFile, JSON.stringify(descriptor), { mode: 0o600 });
    const controlFile = join(owned, 'control.json');
    writeFileSync(controlFile, JSON.stringify({ host: '127.0.0.1', port, username: 'postgres', password: adminPassword, sslmode: 'disable' }), { mode: 0o600 });
    return { container, runtime, descriptor, descriptorFile, controlFile, sql, close, secrets: [key, runtimePassword, adminPassword] };
  } catch (error) { close(); throw error; }
}
