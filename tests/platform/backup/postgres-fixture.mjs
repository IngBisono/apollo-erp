import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { waitForPostgres } from '../../../scripts/core/postgres.mjs';
import { pin, root, run } from '../../../scripts/core/runtime.mjs';
import { setTimeout as delay } from 'node:timers/promises';

export async function verifyI21Removal(container, volumes, { execute = run, pause = () => delay(100), attempts = 50 } = {}) {
  execute('docker', ['info', '--format={{.ServerVersion}}'], { timeout: 5000 });
  for (let attempt = 0; attempt < attempts; attempt++) {
    const present = execute('docker', ['ps', '--all', '--quiet', '--filter', `name=^/${container}$`], { timeout: 5000 });
    const remaining = volumes.map(volume => execute('docker', ['volume', 'ls', '--quiet', '--filter', `name=^${volume}$`], { timeout: 5000 }));
    if (present === '' && remaining.every(value => value === '')) return;
    if (attempt + 1 < attempts) await pause();
  }
  throw new Error('I21 fixture resources remain after bounded cleanup.');
}

const ABSENT = /no such (container|object)|is not running|already in progress|removal of container .* is already in progress/i;
const detail = error => String(error?.stderr || error?.message || error).split('\n').map(line => line.trim()).filter(Boolean).slice(-2).join(' | ').slice(0, 300);

export function i21Volumes(execute, container) {
  return JSON.parse(execute('docker', ['inspect', '--format={{json .Mounts}}', container], { timeout: 15000 }))
    .filter(mount => mount.Type === 'volume').map(mount => mount.Name);
}

// Stop and remove a fixture container with bounded retries. `--rm` makes the daemon remove it
// asynchronously, so inspect/stop can legitimately report it gone or mid-removal; that is
// distinguished from a real failure by proving absence at the end. A real failure keeps its cause.
export async function removeI21Container(container, { execute = run, pause = () => delay(250), attempts = 5, verify = verifyI21Removal, knownVolumes = [] } = {}) {
  // Volumes recorded at startup stay authoritative even when --rm already removed the container.
  let volumes = [...knownVolumes]; let cause;
  try {
    const labels = JSON.parse(execute('docker', ['inspect', '--format={{json .Config.Labels}}', container], { timeout: 15000 }));
    assert.equal(labels.app, 'apollo-i21-test');
    volumes = [...new Set([...volumes, ...i21Volumes(execute, container)])];
  } catch (error) {
    if (!ABSENT.test(detail(error))) throw new Error(`I21 container inspect failed: ${detail(error)}`);
  }
  for (let attempt = 0; attempt < attempts; attempt++) {
    try { execute('docker', ['stop', '--time', '20', container], { timeout: 60000 }); cause = undefined; break; }
    catch (error) {
      cause = error; if (ABSENT.test(detail(error))) { cause = undefined; break; }
      if (attempt + 1 < attempts) await pause();
    }
  }
  try { await verify(container, volumes, { execute, pause }); }
  catch (error) { throw new Error(`${error.message}${cause ? ` Last stop error: ${detail(cause)}` : ''}`); }
}

export async function i21Fixture(owned) {
  const container = `apollo-i21-${randomUUID()}`;
  const adminPassword = randomBytes(32).toString('hex');
  let started = false; let volumes = [];
  const sql = (input, database = 'apollo_i21') => {
    try {
      return run('docker', ['exec', '--interactive', '-e', 'PGPASSWORD', container, 'psql', '--no-psqlrc',
        '--host=127.0.0.1', '--username=postgres', `--dbname=${database}`, '--set=ON_ERROR_STOP=1',
        '--tuples-only', '--no-align'], { input, env: { ...process.env, PGPASSWORD: adminPassword }, timeout: 15000 });
    } catch { throw new Error('Synthetic i21 control failed.'); }
  };
  const close = async () => { if (started) { await removeI21Container(container, { knownVolumes: volumes }); started = false; } };
  try {
    run('docker', ['run', '--detach', '--rm', '--name', container, '--label', 'app=apollo-i21-test',
      '-e', 'POSTGRES_PASSWORD', '-p', '127.0.0.1::5432', 'postgres:16'], {
      env: { ...process.env, POSTGRES_PASSWORD: adminPassword },
    });
    started = true; volumes = i21Volumes(run, container); await waitForPostgres(run, container, 'postgres');
    const endpoint = run('docker', ['port', container, '5432/tcp']);
    assert.match(endpoint, /^127\.0\.0\.1:\d+$/);
    const port = Number(endpoint.split(':')[1]);
    const runtime = join(owned, 'runtime');
    for (const part of ['environment', 'cache', 'storage/app/private', 'storage/app/public',
      'storage/framework/cache/data', 'storage/framework/sessions', 'storage/framework/views', 'storage/logs']) {
      mkdirSync(join(runtime, part), { recursive: true, mode: 0o700 });
    }
    const descriptor = { schema_version: 1, operator_id: 'operator-i21', installation_id: randomUUID(),
      environment: 'preview', release_sha: run('git', ['rev-parse', 'HEAD'], { cwd: root }), core_revision: pin,
      runtime_root: runtime, database_name: 'apollo_i21', trusted_origin: `http://127.0.0.1:${port}`,
      cookie_name: 'apollo_i21', key_reference: 'keyref:operator-i21/app-v1' };
    const runtimePassword = randomBytes(32).toString('hex');
    sql(`CREATE DATABASE apollo_i21; CREATE ROLE i21_runtime LOGIN PASSWORD '${runtimePassword}'
      NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
      REVOKE CONNECT ON DATABASE postgres, template1 FROM PUBLIC;`, 'postgres');
    const binding = readFileSync(join(root, 'modules/Apollo/Platform/database/installation-binding.sql'), 'utf8');
    run('docker', ['exec', '--interactive', '-e', 'PGPASSWORD', container, 'psql', '--no-psqlrc',
      '--host=127.0.0.1', '--username=postgres', '--dbname=apollo_i21', '--set=ON_ERROR_STOP=1',
      '--set=database_name=apollo_i21', '--set=operator_id=operator-i21',
      `--set=installation_id=${descriptor.installation_id}`, '--set=runtime_role=i21_runtime'], {
      input: `BEGIN;\n${binding}\nCOMMIT;`, env: { ...process.env, PGPASSWORD: adminPassword }, timeout: 15000,
    });
    const key = `base64:${randomBytes(32).toString('base64')}`;
    writeFileSync(join(runtime, 'environment/.env.apollo'), `APP_KEY=${key}\nDB_HOST=127.0.0.1\nDB_PORT=${port}\nDB_USERNAME=i21_runtime\nDB_PASSWORD=${runtimePassword}\nDB_SSLMODE=disable\n`, { mode: 0o600 });
    const descriptorFile = join(runtime, 'deployment.json');
    writeFileSync(descriptorFile, JSON.stringify(descriptor), { mode: 0o600 });
    const controlFile = join(owned, 'control.json');
    writeFileSync(controlFile, JSON.stringify({ host: '127.0.0.1', port, username: 'postgres', password: adminPassword, sslmode: 'disable' }), { mode: 0o600 });
    return { container, runtime, descriptor, descriptorFile, controlFile, sql, close, secrets: [key, runtimePassword, adminPassword] };
  } catch (error) { await close(); throw error; }
}
