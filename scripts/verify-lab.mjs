import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { assertCheckout, core, php, root, run } from './core/runtime.mjs';
import { checkHttp } from '../tests/lab/http.mjs';

const mode = process.argv[2];
const moduleRoot = resolve(root, 'modules/Apollo/Lab');
function files(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = resolve(directory, entry.name);
    return entry.isDirectory() ? files(path) : [path];
  });
}
function independent(source) {
  assert.doesNotMatch(source, /Illuminate\\|Symfony\\|Webkul\\|Apollo\\Lab\\Infrastructure|Apollo\\Lab\\Interfaces|\b(?:app|config|env|DB)\s*\(/);
}
async function freePort() {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise((done, reject) => server.close(error => error ? reject(error) : done()));
  return port;
}
async function stop(child) {
  if (child && child.exitCode === null && child.signalCode === null) {
    const exited = once(child, 'exit');
    child.kill();
    await exited;
  }
}
assertCheckout();
if (mode === 'unit') {
  assert.throws(() => independent('use Illuminate\\Database\\Connection;'));
  for (const folder of ['Domain', 'Application']) {
    for (const file of files(resolve(moduleRoot, 'src', folder))) independent(readFileSync(file, 'utf8'));
  }
  for (const file of files(resolve(root, 'apps/backoffice/src'))) {
    assert.doesNotMatch(readFileSync(file, 'utf8'), /from\s+["'][^"']*(?:\/lab\/|modules\/Apollo|apps\/core)/);
  }
  console.log(run(php, [resolve(root, 'tests/lab/unit.php')]));
  console.log('Apollo lab unit and architecture verified');
} else if (mode === 'quality') {
  console.log(run(process.execPath, [resolve(root, 'scripts/verify-core.mjs'), 'quality']));
  const paths = [moduleRoot, resolve(root, 'tests/lab')];
  for (const file of paths.flatMap(files).filter(path => path.endsWith('.php'))) run(php, ['-l', file]);
  console.log(run(php, ['vendor/bin/pint', '--test', ...paths]));
  console.log(run(php, ['vendor/bin/phpstan', 'analyse', resolve(moduleRoot, 'src'),
    `--autoload-file=${resolve(root, 'tests/lab/support.php')}`, '--level=5', '--no-progress', '--memory-limit=512M']));
  console.log('Apollo lab quality verified');
} else if (mode === 'integration') {
  for (const file of ['bootstrap/cache/config.php', 'bootstrap/cache/routes-v7.php']) {
    assert.ok(!existsSync(resolve(core, file)), `Cached configuration is not allowed: ${file}`);
  }
  const name = `apollo-lab-${randomUUID()}`;
  const password = randomBytes(24).toString('hex');
  const env = { ...process.env, POSTGRES_PASSWORD: password, DB_PASSWORD: password,
    APP_ENV: 'testing', APP_DEBUG: 'false', APP_KEY: `base64:${randomBytes(32).toString('base64')}`,
    APP_CONFIG_CACHE: resolve(core, 'bootstrap/cache/config.php'), DB_CONNECTION: 'pgsql',
    DB_HOST: '127.0.0.1', DB_DATABASE: 'apollo_lab_test', DB_USERNAME: 'postgres', DB_URL: '', DATABASE_URL: '',
    CACHE_STORE: 'array', SESSION_DRIVER: 'array', QUEUE_CONNECTION: 'sync', MAIL_MAILER: 'array',
    APOLLO_LAB_ENABLED: '1', APOLLO_TEST_CONTAINER: name,
  };
  let started = false;
  let server;
  let peer;
  let serverErrors = '';
  const startPhp = (port, enabled = '1') => {
    const child = spawn(php, ['-d', 'display_errors=0', '-S', `127.0.0.1:${port}`, resolve(root, 'apps/apollo/lab-router.php')], {
      cwd: root, env: { ...env, APOLLO_LAB_ENABLED: enabled }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.on('data', () => {});
    child.stderr.on('data', data => { serverErrors = (serverErrors + data.toString()).slice(-8000); });
    child.on('error', error => { serverErrors += `PHP process error: ${error.code ?? 'unknown'}`; });
    return child;
  };
  try {
    run('docker', ['run', '--detach', '--rm', '--name', name, '--label', 'app=apollo-lab-test',
      '-e', 'POSTGRES_PASSWORD', '-e', 'POSTGRES_DB=apollo_lab_test', '-p', '127.0.0.1::5432', 'postgres:16'], { env });
    started = true;
    const address = run('docker', ['port', name, '5432/tcp']);
    assert.match(address, /^127\.0\.0\.1:\d+$/);
    env.DB_PORT = address.split(':')[1];
    let ready = false;
    for (let attempt = 0; attempt < 45; attempt++) {
      try { run('docker', ['exec', name, 'pg_isready', '-U', 'postgres', '-d', 'apollo_lab_test']); ready = true; break; }
      catch { await setTimeout(1000); }
    }
    assert.ok(ready, 'PostgreSQL did not start');
    console.log(run(php, [resolve(root, 'tests/lab/database.php')], { env }));
    const backendPort = await freePort();
    env.APOLLO_LAB_UI_PORT = String(await freePort());
    env.APOLLO_LAB_ORIGIN = `http://127.0.0.1:${env.APOLLO_LAB_UI_PORT}`;
    env.APOLLO_LAB_BACKEND_URL = `http://127.0.0.1:${backendPort}`;
    async function waitForPhp(child, url) {
      for (let attempt = 0; attempt < 40; attempt++) {
        assert.equal(child.exitCode, null, 'PHP exited before becoming ready');
        try {
          const response = await fetch(url + '/api/lab/v1/zones', {
            headers: { 'X-Apollo-Lab': '1' }, signal: AbortSignal.timeout(1000),
          });
          if (response.ok) return;
          throw new Error(`PHP startup returned ${response.status}`);
        } catch (error) {
          if (!(error instanceof TypeError) && error.name !== 'TimeoutError') throw error;
        }
        await setTimeout(250);
      }
      throw new Error('PHP HTTP server did not become ready');
    }
    server = startPhp(backendPort);
    await waitForPhp(server, env.APOLLO_LAB_BACKEND_URL);
    const peerPort = await freePort();
    peer = startPhp(peerPort);
    await waitForPhp(peer, `http://127.0.0.1:${peerPort}`);
    const saved = await checkHttp(env.APOLLO_LAB_BACKEND_URL, `http://127.0.0.1:${peerPort}`);
    await stop(peer);
    await stop(server);
    server = startPhp(backendPort);
    await waitForPhp(server, env.APOLLO_LAB_BACKEND_URL);
    const page = await (await fetch(env.APOLLO_LAB_BACKEND_URL + '/api/lab/v1/zones', {
      headers: { 'X-Apollo-Lab': '1' }, signal: AbortSignal.timeout(15000),
    })).json();
    assert.deepEqual(page.data.find(zone => zone.id === saved.id), saved, 'Data survives PHP restart');
    const backoffice = resolve(root, 'apps/backoffice');
    console.log(run(process.execPath, [resolve(backoffice, 'node_modules/@playwright/test/cli.js'), 'test'], {
      cwd: backoffice, env, timeout: 180_000,
    }));
    const counts = run('docker', ['exec', name, 'psql', '-U', 'postgres', '-d', 'apollo_lab_test', '-Atc',
      "SELECT count(*) FROM apollo_lab_zones z WHERE (SELECT count(*) FROM apollo_lab_outbox o WHERE o.zone_id=z.id) <> z.version"]);
    assert.equal(counts, '0', 'Every committed version has exactly one event');
    assert.doesNotMatch(serverErrors, /Apollo lab .*failed|Fatal error|PHP Warning/);
    await stop(server);
    server = startPhp(backendPort, '0');
    let disabled = false;
    for (let attempt = 0; attempt < 20; attempt++) {
      try {
        const response = await fetch(env.APOLLO_LAB_BACKEND_URL + '/api/lab/v1/zones', {
          headers: { 'X-Apollo-Lab': '1' }, signal: AbortSignal.timeout(1000),
        });
        assert.equal(response.status, 404, 'Laboratory must be disabled by default');
        disabled = true;
        break;
      } catch (error) {
        if (!(error instanceof TypeError) && error.name !== 'TimeoutError') throw error;
        await setTimeout(250);
      }
    }
    assert.ok(disabled, 'Disabled server did not start');
  } catch (error) {
    throw new Error(`${error.stdout ?? ''}\n${error.stderr ?? ''}\n${error.message}\n${serverErrors}`.replaceAll(password, '[redacted]'));
  } finally {
    try { await stop(server); await stop(peer); }
    finally { if (started) run('docker', ['stop', name]); }
  }
  console.log('Apollo persistent lab integration verified');
} else throw new Error('Usage: node scripts/verify-lab.mjs unit|quality|integration');
