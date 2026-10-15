// Synthetic disposable-test control plane. Never accepts external DB coordinates.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { waitForPostgres } from '../core/postgres.mjs';
import { root, run } from '../core/runtime.mjs';

export async function createBindingCluster() {
  const container = `apollo-binding-${randomUUID()}`;
  const adminPassword = randomBytes(32).toString('hex');
  let started = false;
  const sql = (database, input, { user = 'postgres', password = adminPassword, variables = {} } = {}) => {
    assert.match(database, /^[a-z_][a-z0-9_]{0,62}$/);
    assert.match(user, /^[a-z_][a-z0-9_]{0,62}$/);
    const args = ['exec', '--interactive', '-e', 'PGPASSWORD', container, 'psql', '--no-psqlrc',
      '--host=127.0.0.1', `--username=${user}`, `--dbname=${database}`, '--set=ON_ERROR_STOP=1', '--tuples-only', '--no-align'];
    for (const [key, value] of Object.entries(variables)) {
      assert.ok(['database_name', 'operator_id', 'installation_id', 'runtime_role', 'principal_id',
        'owner_reference', 'policy_sha256', 'registration_id', 'registration_reference'].includes(key));
      args.push(`--set=${key}=${value}`);
    }
    try { return run('docker', args, { input, env: { ...process.env, PGPASSWORD: password }, timeout: 15_000 }); }
    catch { throw new Error('Synthetic database control failed.'); }
  };
  const close = () => { if (started) { run('docker', ['stop', container]); started = false; } };
  try {
    run('docker', ['run', '--detach', '--rm', '--name', container, '--label', 'app=apollo-binding-test',
      '-e', 'POSTGRES_PASSWORD', '-p', '127.0.0.1::5432', 'postgres:16'], {
      env: { ...process.env, POSTGRES_PASSWORD: adminPassword },
    });
    started = true;
    await waitForPostgres(run, container, 'postgres');
    // Close maintenance PUBLIC defaults only inside this owned disposable cluster.
    sql('postgres', 'REVOKE CONNECT ON DATABASE postgres, template1 FROM PUBLIC;');
    const endpoint = run('docker', ['port', container, '5432/tcp']);
    assert.match(endpoint, /^127\.0\.0\.1:\d+$/);
    return { container, port: endpoint.split(':')[1], sql, close };
  } catch (error) { close(); throw error; }
}

export function provisionBinding(cluster, descriptor, { bind = true } = {}) {
  assert.match(descriptor.database_name, /^[a-z_][a-z0-9_]{0,62}$/);
  const role = `${descriptor.database_name}_runtime`;
  assert.ok(role.length <= 63);
  const password = randomBytes(32).toString('hex');
  cluster.sql('postgres', `CREATE DATABASE ${descriptor.database_name};\nCREATE ROLE ${role} LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;`);
  cluster.sql(descriptor.database_name, `REVOKE CONNECT ON DATABASE ${descriptor.database_name} FROM PUBLIC;`);
  if (bind) {
    const source = readFileSync(join(root, 'modules/Apollo/Platform/database/installation-binding.sql'), 'utf8');
    cluster.sql(descriptor.database_name, `BEGIN;\n${source}\nCOMMIT;`, { variables: {
      database_name: descriptor.database_name, operator_id: descriptor.operator_id,
      installation_id: descriptor.installation_id, runtime_role: role,
    } });
  }
  return { role, password };
}
