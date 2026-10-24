import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { php, root, run } from '../../scripts/core/runtime.mjs';
import { runOwnerRecovery } from '../../scripts/platform/owner-recovery.mjs';
import { supervise } from '../../scripts/platform/owner-supervision.mjs';
import { prepareDeployment } from '../../scripts/platform/runtime-launcher.mjs';
import { launchDeploymentHttp } from '../../scripts/platform/lifecycle/http.mjs';
import { runDeploymentMigrations } from '../../scripts/platform/lifecycle/migrations.mjs';
import { lifecycleFixture } from '../platform/lifecycle/fixture.mjs';
import { createOwnerCompositionHost } from '../platform/owner-composition-host.mjs';

const owner = createOwnerCompositionHost(); let fixture, server;
const portProbe = createServer();
try {
  await new Promise((done, reject) => { portProbe.once('error', reject); portProbe.listen(0, '127.0.0.1', done); });
  const origin = `http://127.0.0.1:${portProbe.address().port}`;
  await new Promise((done, reject) => portProbe.close(error => error ? reject(error) : done()));
  const owned = join(owner.root, 'runtime-proof'); mkdirSync(owned); owner.setPrivate(owned);
  fixture = await lifecycleFixture(owned, origin);
  runDeploymentMigrations(fixture.descriptorFile, fixture.controlFile);
  const { environment } = prepareDeployment(fixture.descriptorFile);
  const binary = run(php, ['-r', 'echo PHP_BINARY;']);
  async function probe(file, action, input = {}) {
    assert.ok(['owner-recovery-runtime-fixture.php', 'owner-recovery-composition-fixture.php'].includes(file));
    const result = await supervise(binary, ['-d', 'display_errors=0', '-d', 'log_errors=0',
      join(root, 'tests/identity', file), action], JSON.stringify(input),
    { ...environment, APOLLO_OWNER_COMPOSITION_TEST: fixture.container }, 60000);
    const data = JSON.parse(result.output);
    if (Object.hasOwn(data, 'error')) {
      const allowed = ['guard', 'seed', 'snapshot', 'inspect', 'expire-artifact', 'enroll', 'private-consumption', 'pending-login',
        'start-enrollment', 'single-use-grant', 'confirm-enrollment', 'canonical-storage', 'old-and-new-codes'];
      throw new Error(`Synthetic owner runtime probe failed (${allowed.includes(data.stage) ? data.stage : 'unavailable'}).`);
    }
    return data;
  }
  const composition = (action, input) => probe('owner-recovery-composition-fixture.php', action, input);
  const runtime = (action, input) => probe('owner-recovery-runtime-fixture.php', action, input);
  const password = randomBytes(32).toString('hex');
  const seeded = await composition('seed', { membership: randomUUID(), password });
  const policy = { schema_version: 1, operator_id: fixture.descriptor.operator_id, installation_id: fixture.descriptor.installation_id,
    principal_id: owner.principalId, owner_reference: 'SYNTHETIC-OWNER-RUNTIME' };
  const bytes = JSON.stringify(policy); writeFileSync(owner.policyFile, bytes); owner.setPrivate(owner.policyFile);
  const variables = { database_name: fixture.descriptor.database_name, operator_id: policy.operator_id, installation_id: policy.installation_id,
    runtime_role: 'lifecycle_runtime', principal_id: policy.principal_id, owner_reference: policy.owner_reference,
    policy_sha256: createHash('sha256').update(bytes).digest('hex'), registration_id: randomUUID(), registration_reference: 'SYNTHETIC-VERIFIED' };
  assert.ok(Object.values(variables).every(value => /^[A-Za-z0-9:_-]+$/.test(value)));
  const settings = Object.entries(variables).map(([key, value]) => String.raw`\set ${key} ${value}`).join('\n');
  fixture.sql(`${settings}\nBEGIN;\n${readFileSync(join(root, 'modules/Apollo/Platform/database/installation-owner.sql'), 'utf8')}\nCOMMIT;`);
  server = await launchDeploymentHttp(fixture.descriptorFile, { readyTimeoutMs: 60000 });
  const baseline = await composition('snapshot');
  const intent = revision => ({ operation_id: randomUUID(), user_id: seeded.user_id, expected_revision: revision,
    personally_verified: true, reason: 'Synthetic personally verified owner recovery', evidence_reference: 'SYNTHETIC-RUNTIME' });
  const authorize = value => runOwnerRecovery(fixture.descriptorFile, owner.policyFile, 'authorize', value);
  const cleanup = () => runOwnerRecovery(fixture.descriptorFile, owner.policyFile, 'cleanup', {});
  const lost = intent(0), canary = join(owner.deliveryDirectory, `${lost.operation_id}.grant`);
  writeFileSync(canary, 'synthetic-owner-delivery-refusal', { flag: 'wx', mode: 0o600 }); owner.setPrivate(canary);
  await assert.rejects(authorize(lost), error => error.message === 'Owner recovery unavailable.' && error.uncertain === true);
  assert.deepEqual(await runtime('inspect'), { pending: true, revision: 1, grants: 1 });
  const uncertain = await composition('snapshot');
  assert.equal(uncertain.memberships, baseline.memberships); assert.equal(uncertain.password, baseline.password);
  await assert.rejects(cleanup()); assert.deepEqual(await composition('snapshot'), uncertain);
  assert.ok(lstatSync(canary).isFile() && lstatSync(canary).nlink === 1 && realpathSync(canary) === canary);
  assert.equal(readFileSync(canary, 'utf8'), 'synthetic-owner-delivery-refusal'); unlinkSync(canary);
  assert.equal((await authorize(lost)).status, 'reconciled');
  assert.deepEqual(readdirSync(owner.deliveryDirectory), []); assert.deepEqual(await composition('snapshot'), uncertain);

  const expired = intent(1); assert.equal((await authorize(expired)).status, 'delivered');
  const privateInput = operation_id => ({ policy: owner.policyFile, operation_id });
  await runtime('expire-artifact', privateInput(expired.operation_id));
  const beforeCleanup = await composition('snapshot');
  assert.deepEqual(await cleanup(), { status: 'cleaned', removed: 1 });
  assert.deepEqual(await runtime('inspect'), { pending: true, revision: 2, grants: 2 });
  assert.deepEqual(await composition('snapshot'), beforeCleanup);
  assert.equal((await authorize(expired)).status, 'reconciled'); assert.deepEqual(readdirSync(owner.deliveryDirectory), []);

  const renewed = intent(2); assert.equal((await authorize(renewed)).status, 'delivered');
  assert.deepEqual(await runtime('enroll', { ...privateInput(renewed.operation_id), password, password_digest: baseline.password }), { status: 'enrolled', revision: 4 });
  assert.deepEqual(await runtime('inspect'), { pending: false, revision: 4, grants: 3 });
  const recovered = await composition('snapshot');
  assert.equal(recovered.memberships, baseline.memberships); assert.equal(recovered.password, baseline.password);
  assert.equal((await authorize(renewed)).status, 'reconciled'); assert.deepEqual(readdirSync(owner.deliveryDirectory), []);
  assert.deepEqual(await cleanup(), { status: 'cleaned', removed: 0 });
  assert.ok(!existsSync(join(owner.deliveryDirectory, `${renewed.operation_id}.grant`)));
  console.log('Apollo owner executor committed recovery verified');
} finally {
  if (portProbe.listening) await new Promise(resolve => portProbe.close(resolve));
  try { await server?.stop(); } finally { try { fixture?.close(); } finally { owner.close(); } }
}
