// Explicit synthetic development probe; does NOT certify an authentic release.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { appendFileSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { php, root } from '../../../scripts/core/runtime.mjs';
import { prepareDeployment, runDeploymentCommand } from '../../../scripts/platform/runtime-launcher.mjs';
import { lifecycleFixture } from './fixture.mjs';
import { checkDedicatedIdentity, runIdentityFixture } from './identity.mjs';
import { smtpSink } from '../../identity/smtp-sink.mjs';

const parent = realpathSync(tmpdir());
const owned = mkdtempSync(join(parent, 'apollo-lifecycle-probe-'));
let fixture;
let server;
let mail;
try {
  const reserve = createServer(); await new Promise(resolve => reserve.listen(0, '127.0.0.1', resolve));
  const port = reserve.address().port; await new Promise(resolve => reserve.close(resolve));
  const origin = `http://127.0.0.1:${port}`;
  fixture = await lifecycleFixture(owned, origin);
  mail = await smtpSink();
  appendFileSync(join(fixture.runtime, 'environment/.env.apollo'), `APOLLO_LOCAL_SMTP_PORT=${mail.port}\n`);
  const { environment } = prepareDeployment(fixture.descriptorFile);
  const command = spawnSync(php, ['-d', 'display_errors=0', '-d', 'log_errors=0',
    join(root, 'modules/Apollo/Platform/src/Runtime/migrate.php'), fixture.controlFile], {
    cwd: root, env: environment, encoding: 'utf8', timeout: 120000, windowsHide: true,
  });
  assert.equal(command.error, undefined); assert.equal(command.status, 0, command.stderr);
  assert.equal(command.stderr, ''); assert.equal(command.stdout, 'Apollo deployment migrations completed.\n');
  assert.ok(fixture.secrets.every(secret => !`${command.stdout}${command.stderr}`.includes(secret)));
  assert.equal(fixture.sql('SELECT count(*) FROM migrations;'), '23');
  assert.equal(fixture.sql('SELECT count(*) FROM cache_locks;'), '0');
  runDeploymentCommand(fixture.descriptorFile, 'apollo:about');
  await runIdentityFixture(fixture.descriptorFile, 'canonical-user.php');
  runDeploymentCommand(fixture.descriptorFile, 'config:cache');
  runDeploymentCommand(fixture.descriptorFile, 'apollo:about');
  const envFile = join(fixture.runtime, 'environment/.env.apollo');
  const configuredEnv = readFileSync(envFile, 'utf8');
  for (const portOverride of ['0', '65536', '02525', '2525 ']) {
    writeFileSync(envFile, configuredEnv.replace(`APOLLO_LOCAL_SMTP_PORT=${mail.port}`, `APOLLO_LOCAL_SMTP_PORT="${portOverride}"`));
    assert.throws(() => runDeploymentCommand(fixture.descriptorFile, 'apollo:about'), { code: 'runtime_command_failed' });
  }
  const changedPort = mail.port === 2525 ? 2526 : 2525;
  writeFileSync(envFile, configuredEnv.replace(`APOLLO_LOCAL_SMTP_PORT=${mail.port}`, `APOLLO_LOCAL_SMTP_PORT=${changedPort}`));
  assert.throws(() => runDeploymentCommand(fixture.descriptorFile, 'apollo:about'), { code: 'runtime_command_failed' });
  writeFileSync(envFile, configuredEnv);
  const instance = randomUUID();
  server = spawn(php, ['-d', 'display_errors=0', '-d', 'log_errors=0', '-S', `127.0.0.1:${port}`,
    '-t', join(root, 'apps/apollo'), join(root, 'apps/apollo/deployment-router.php')], {
    cwd: root, env: { ...environment, APOLLO_HTTP_INSTANCE: instance }, windowsHide: true, stdio: 'ignore',
  });
  let ready = false;
  let lastStatus = 0;
  let listenerMatch = false;
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      const response = await fetch(`${origin}/api/apollo/v1/session`, { signal: AbortSignal.timeout(1000) });
      lastStatus = response.status;
      listenerMatch = response.headers.get('X-Apollo-Listener') === instance;
      if (response.status === 200 && response.headers.get('X-Apollo-Listener') === instance) {
        assert.equal((await response.json()).data.authenticated, false); ready = true; break;
      }
    } catch { /* Synthetic startup only. */ }
    await delay(100);
  }
  assert.ok(ready, `Dedicated session route must boot (status=${lastStatus}, own_listener=${listenerMatch})`);
  assert.ok(Number(fixture.sql('SELECT count(*) FROM sessions;')) > 0);
  for (const path of ['/admin', '/customer', '/.env', '/deployment-http.php', '/api/lab/v1/zones']) {
    assert.equal((await fetch(origin + path)).status, 404);
  }
  assert.equal((await fetch(`${origin}/api/apollo/v1/identity`)).status, 401);
  await checkDedicatedIdentity(fixture, origin, mail, { canonical: false });
  console.log('Synthetic migration control verified (release authenticity not asserted)');
} finally {
  if (server && server.exitCode === null) {
    const stopped = new Promise(resolve => server.once('exit', resolve)); server.kill();
    await Promise.race([stopped, delay(3000)]);
    if (server.exitCode === null) { server.kill('SIGKILL'); await Promise.race([stopped, delay(3000)]); }
    assert.ok(server.exitCode !== null || server.signalCode !== null);
  }
  try { await mail?.close(); } finally {
    try { fixture?.close(); } finally {
      assert.equal(dirname(realpathSync(owned)), parent); assert.equal(realpathSync(owned), owned);
      rmSync(owned, { recursive: true });
    }
  }
}
