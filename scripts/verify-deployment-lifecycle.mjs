import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { createServer } from 'node:net';
import { appendFileSync, existsSync, lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { assertCheckout, assertCoreComposition, root, run } from './core/runtime.mjs';
import { launchDeploymentHttp } from './platform/lifecycle/http.mjs';
import { checkAndBuildDeployment, deployLocal, rollbackDeployment } from './platform/lifecycle/deploy.mjs';
import { runDeploymentMigrations } from './platform/lifecycle/migrations.mjs';
import { superviseDeployment } from './platform/lifecycle/supervision.mjs';
import { verifyRelease } from './platform/lifecycle/release.mjs';
import { runDeploymentCommand } from './platform/runtime-launcher.mjs';
import { lifecycleFixture } from '../tests/platform/lifecycle/fixture.mjs';
import { checkDedicatedIdentity } from '../tests/platform/lifecycle/identity.mjs';
import { smtpSink } from '../tests/identity/smtp-sink.mjs';

const sha = run('git', ['rev-parse', 'HEAD'], { cwd: root });
// Never bypass the dirty-checkout guard to make a development test pass.
verifyRelease(sha); assertCheckout(); assertCoreComposition();
const parent = realpathSync(tmpdir()); const owned = mkdtempSync(join(parent, 'apollo-lifecycle-verification-'));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
async function origin() {
  const socket = createServer(); await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve));
  const port = socket.address().port; await new Promise(resolve => socket.close(resolve)); return `http://127.0.0.1:${port}`;
}
let fixture; let failed; let server; let deployment; let mail; let occupied;
try {
  fixture = await lifecycleFixture(owned, await origin());
  mail = await smtpSink();
  appendFileSync(join(fixture.runtime, 'environment/.env.apollo'), `APOLLO_LOCAL_SMTP_PORT=${mail.port}\n`);
  const original = readFileSync(fixture.descriptorFile);
  writeFileSync(fixture.descriptorFile, JSON.stringify({ ...fixture.descriptor, release_sha: 'a'.repeat(40) }));
  assert.throws(() => checkAndBuildDeployment(fixture.descriptorFile), { code: 'build_failed' });
  writeFileSync(fixture.descriptorFile, original);
  const deployed = await deployLocal(fixture.descriptorFile, fixture.controlFile);
  deployment = deployed;
  server = deployed.server;
  assert.equal(deployed.receipt.release_sha, sha); assert.equal(deployed.receipt.environment, 'preview');
  assert.match(deployed.receipt.source_fingerprint, /^[a-f0-9]{64}$/);
  assert.ok(deployed.receipt.files.length > 1);
  for (const item of deployed.receipt.files) {
    assert.equal(hash(readFileSync(join(deployed.artifact, 'assets', item.path))), item.sha256);
  }
  const request = async path => fetch(server.origin + path, { signal: AbortSignal.timeout(15000) });
  const session = await request('/api/apollo/v1/session');
  assert.equal(session.status, 200);
  const sessionData = (await session.json()).data;
  assert.equal(sessionData.authenticated, false);
  const cookie = session.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
  assert.ok(Number(fixture.sql('SELECT count(*) FROM sessions;')) > 0);
  for (const path of ['/admin', '/customer', '/.env', '/deployment-http.php', '/api/lab/v1/zones']) {
    assert.equal((await request(path)).status, 404);
  }
  assert.equal((await request('/api/apollo/v1/identity')).status, 401);
  await checkDedicatedIdentity(fixture, server.origin, mail);
  // Actual post-bootstrap PDO error: keep the original table/data and restore
  // its name in finally. This is an owned disposable negative fixture only.
  fixture.sql('ALTER TABLE users RENAME TO lifecycle_users_before_failure');
  try {
    const routedFailure = await fetch(server.origin + '/api/apollo/v1/session/login', {
      method: 'POST', headers: { Cookie: cookie, 'X-CSRF-TOKEN': sessionData.csrf_token,
        'Content-Type': 'application/json', Origin: server.origin },
      body: JSON.stringify({ email: 'synthetic@example.invalid', password: 'synthetic-not-a-secret' }),
      signal: AbortSignal.timeout(15000),
    });
    assert.equal(routedFailure.status, 500);
    assert.deepEqual(await routedFailure.json(), { error: { code: 'server_error', message: 'No fue posible completar la solicitud.' } });
    assert.match(routedFailure.headers.get('X-Apollo-Trace'), /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
  } finally { fixture.sql('ALTER TABLE lifecycle_users_before_failure RENAME TO users'); }
  assert.equal((await fetch(server.origin + '/api/apollo/v1/session', { headers: { Origin: 'https://foreign.example.invalid' } })).status, 403);
  const environmentFile = join(fixture.runtime, 'environment/.env.apollo');
  const privateEnvironment = readFileSync(environmentFile);
  writeFileSync(environmentFile, 'APP_KEY=SYNTHETIC-PRIVATE-INVALID\n');
  const bootstrapFailure = await request('/api/apollo/v1/session');
  assert.ok(bootstrapFailure.status >= 500);
  const publicFailure = await bootstrapFailure.text();
  assert.doesNotMatch(publicFailure, /SYNTHETIC|password|exception|\.php|SQLSTATE|runtime_root/);
  assert.ok(fixture.secrets.every(secret => !publicFailure.includes(secret)));
  const error = JSON.parse(publicFailure).error;
  assert.ok(['server_error', 'service_unavailable'].includes(error.code));
  assert.equal(typeof error.message, 'string'); assert.ok(error.message.length > 0);
  writeFileSync(environmentFile, privateEnvironment);
  assert.equal((await request('/api/apollo/v1/session')).status, 200);
  const observation = runDeploymentCommand(fixture.descriptorFile, 'apollo:observe');
  assert.equal(observation.status, 'healthy');
  assert.ok(Object.keys(observation.metrics.minutes).length > 0);
  const config = join(fixture.runtime, 'cache/config.php');
  const configBefore = hash(readFileSync(config));
  const cached = readFileSync(config, 'utf8');
  assert.ok(!cached.includes('App\\\\Providers\\\\Filament\\\\AdminPanelProvider'));
  assert.ok(!cached.includes('App\\\\Providers\\\\Filament\\\\CustomerPanelProvider'));
  fixture.sql("INSERT INTO users(name,email,password) VALUES ('Synthetic lifecycle survivor','survivor@example.invalid','not-loginable')");
  const usersSnapshot = () => hash(fixture.sql("SELECT coalesce(jsonb_agg(to_jsonb(u) ORDER BY id), '[]'::jsonb)::text FROM users u"));
  const survivor = usersSnapshot();
  const workerFailure = assert.rejects(superviseDeployment(deployed, new EventEmitter()), { code: 'child_exited' });
  await deployed.worker.stop(); await workerFailure;
  await deployed.stop(); deployment = undefined; server = undefined;

  // Keep descriptor and cached preview identical: an unrelated cache mismatch
  // must not masquerade as a provisioning failure. The JSON schema, destination
  // and principal are valid, but PostgreSQL must reject this control password.
  runDeploymentCommand(fixture.descriptorFile, 'apollo:about');
  const invalidControl = join(owned, 'invalid-control.json');
  writeFileSync(invalidControl, JSON.stringify({
    ...JSON.parse(readFileSync(fixture.controlFile, 'utf8')), password: 'synthetic-wrong-provisioner-password',
  }), { mode: 0o600 });
  assert.throws(() => runDeploymentMigrations(fixture.descriptorFile, invalidControl), { code: 'migrations_failed' });
  assert.equal(hash(readFileSync(config)), configBefore);
  assert.equal(usersSnapshot(), survivor);

  // Explicitly clear the old preview cache before changing the descriptor.
  // With a valid provisioner, this candidate reaches config:cache, then fails
  // to bind the real HTTP listener because our own socket already owns its port.
  runDeploymentCommand(fixture.descriptorFile, 'config:clear');
  assert.ok(!existsSync(config));
  const candidate = { ...fixture.descriptor, environment: 'staging' };
  writeFileSync(fixture.descriptorFile, JSON.stringify(candidate));
  occupied = createServer(socket => socket.destroy());
  await new Promise((resolve, reject) => {
    occupied.once('error', reject);
    occupied.listen({ host: '127.0.0.1', port: Number(new URL(candidate.trusted_origin).port), exclusive: true }, resolve);
  });
  try {
    await assert.rejects(deployLocal(fixture.descriptorFile, fixture.controlFile), { code: 'deployment_failed' });
    assert.ok(occupied.listening);
    assert.notEqual(hash(readFileSync(config)), configBefore);
    // A successful cached bootstrap proves the new cache belongs to staging,
    // rather than accepting the failure of an earlier incompatible preview boot.
    runDeploymentCommand(fixture.descriptorFile, 'apollo:about');
    assert.equal(usersSnapshot(), survivor);
  } finally {
    await new Promise((resolve, reject) => occupied.close(error => error ? reject(error) : resolve()));
    occupied = undefined;
  }
  rollbackDeployment(fixture.descriptorFile, deployed.checkpoint);
  assert.deepEqual(JSON.parse(readFileSync(fixture.descriptorFile)), fixture.descriptor);
  assert.equal(hash(readFileSync(config)), configBefore);
  server = await launchDeploymentHttp(fixture.descriptorFile);
  assert.equal((await request('/api/apollo/v1/session')).status, 200);
  assert.equal(usersSnapshot(), survivor);
  assert.equal(runDeploymentCommand(fixture.descriptorFile, 'apollo:observe --evaluate').status, 'healthy');

  // Positive control for the same staging descriptor/control credentials, now
  // with the port free. Promotion is explicit; the strict cached guard stays on.
  await server.stop(); server = undefined;
  runDeploymentCommand(fixture.descriptorFile, 'config:clear');
  writeFileSync(fixture.descriptorFile, JSON.stringify(candidate));
  const staging = await deployLocal(fixture.descriptorFile, fixture.controlFile);
  deployment = staging;
  server = staging.server;
  assert.equal(staging.receipt.environment, 'staging');
  assert.equal(server.descriptor.environment, 'staging');
  assert.equal((await request('/api/apollo/v1/session')).status, 200);
  assert.equal(usersSnapshot(), survivor);
  const httpFailure = assert.rejects(superviseDeployment(staging, new EventEmitter()), { code: 'child_exited' });
  await staging.server.stop(); await httpFailure;
  await staging.stop(); deployment = undefined; server = undefined;
  rollbackDeployment(fixture.descriptorFile, deployed.checkpoint);
  assert.deepEqual(JSON.parse(readFileSync(fixture.descriptorFile)), fixture.descriptor);
  assert.equal(hash(readFileSync(config)), configBefore);
  assert.equal(usersSnapshot(), survivor);
  server = await launchDeploymentHttp(fixture.descriptorFile);
  assert.equal((await request('/api/apollo/v1/session')).status, 200);

  // PostgreSQL DDL rollback has a positive pre-existing table control. Users and
  // cache created earlier in the same attempted batch must not survive failure.
  failed = await lifecycleFixture(join(owned, 'failed-migration'), await origin());
  failed.sql("CREATE TABLE jobs (sentinel text); INSERT INTO jobs VALUES ('preserve-existing-data')");
  assert.throws(() => runDeploymentMigrations(failed.descriptorFile, failed.controlFile), { code: 'migrations_failed' });
  assert.equal(failed.sql('SELECT sentinel FROM jobs'), 'preserve-existing-data');
  assert.equal(failed.sql("SELECT count(*) FROM pg_tables WHERE schemaname='public' AND tablename IN ('users','cache','migrations')"), '0');
  assert.equal(failed.sql('SELECT operator_id FROM apollo_platform.installation_binding'), failed.descriptor.operator_id);
  assertCoreComposition(); verifyRelease(sha);
  assert.ok(!existsSync(join(root, 'apps/core/.env.testing')));
  console.log('Deployment lifecycle verified');
} finally {
  try {
    if (occupied?.listening) await new Promise((resolve, reject) => occupied.close(error => error ? reject(error) : resolve()));
  } finally {
    try { try { await deployment?.stop(); } finally { await server?.stop(); } } finally {
      try { await mail?.close(); } finally {
        try { try { failed?.close(); } finally { fixture?.close(); } } finally {
          assert.equal(dirname(realpathSync(owned)), parent); assert.equal(realpathSync(owned), owned);
          assert.ok(!lstatSync(owned).isSymbolicLink()); rmSync(owned, { recursive: true });
        }
      }
    }
  }
}
