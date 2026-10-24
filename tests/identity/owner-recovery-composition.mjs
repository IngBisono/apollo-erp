import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { php, root, run } from '../../scripts/core/runtime.mjs';
import { runOwnerRecovery } from '../../scripts/platform/owner-recovery.mjs';
import { supervise } from '../../scripts/platform/owner-supervision.mjs';
import { prepareDeployment } from '../../scripts/platform/runtime-launcher.mjs';
import { runDeploymentMigrations } from '../../scripts/platform/lifecycle/migrations.mjs';
import { lifecycleFixture } from '../platform/lifecycle/fixture.mjs';
import { createWindowsOwnerFixture } from '../platform/owner-policy-windows-fixture.mjs';

// Real current host + dedicated PostgreSQL; no registry or authority double.
assert.equal(process.platform, 'win32', 'This initial composition proof requires its real Windows fixture');
const owner = createWindowsOwnerFixture(); let fixture;
try {
  const owned = join(owner.root, 'composition'); mkdirSync(owned); owner.setPrivate(owned);
  fixture = await lifecycleFixture(owned, 'https://owner.example.invalid');
  runDeploymentMigrations(fixture.descriptorFile, fixture.controlFile);
  const { environment } = prepareDeployment(fixture.descriptorFile);
  const binary = run(php, ['-r', 'echo PHP_BINARY;']);
  async function probe(action, input = {}) {
    const result = await supervise(binary, ['-d', 'display_errors=0', '-d', 'log_errors=0',
      join(root, 'tests/identity/owner-recovery-composition-fixture.php'), action], JSON.stringify(input),
    { ...environment, APOLLO_OWNER_COMPOSITION_TEST: fixture.container }, 60000);
    const data = JSON.parse(result.output);
    if (Object.hasOwn(data, 'error')) {
      const stage = ['guard', 'seed', 'extra-administrator', 'snapshot', 'verify-policy', 'verify-delivery', 'verify-grant', 'verify-revocation', 'verify-password'].includes(data.stage)
        ? data.stage : 'unavailable';
      throw new Error(`Synthetic owner composition probe failed (${stage}).`);
    }
    return data;
  }
  const membership = randomUUID();
  const seeded = await probe('seed', { membership, password: randomBytes(32).toString('hex') });
  assert.ok(Number.isInteger(seeded.user_id) && seeded.user_id > 0);
  const intent = { operation_id: randomUUID(), user_id: seeded.user_id, expected_revision: 0,
    personally_verified: true, reason: 'Synthetic personally verified owner recovery', evidence_reference: 'SYNTHETIC-COMPOSITION' };
  const before = await probe('snapshot');
  const denied = async value => {
    await assert.rejects(runOwnerRecovery(fixture.descriptorFile, owner.policyFile, 'authorize', value),
      error => error.message === 'Owner recovery unavailable.' && error.uncertain === true);
    assert.deepEqual(await probe('snapshot'), before, 'Denied composition must preserve canonical state');
  };
  await denied(intent); // Optional owner registration is not inferred from host control.
  const policy = { schema_version: 1, operator_id: fixture.descriptor.operator_id, installation_id: fixture.descriptor.installation_id,
    principal_id: owner.principalId, owner_reference: 'SYNTHETIC-OWNER-COMPOSITION' };
  const bytes = JSON.stringify(policy); writeFileSync(owner.policyFile, bytes); owner.setPrivate(owner.policyFile);
  const variables = { database_name: fixture.descriptor.database_name, operator_id: policy.operator_id,
    installation_id: policy.installation_id, runtime_role: 'lifecycle_runtime', principal_id: policy.principal_id,
    owner_reference: policy.owner_reference, policy_sha256: createHash('sha256').update(bytes).digest('hex'),
    registration_id: randomUUID(), registration_reference: 'SYNTHETIC-PERSONAL-REGISTRATION' };
  assert.ok(Object.values(variables).every(value => /^[A-Za-z0-9:_-]+$/.test(value)));
  const settings = Object.entries(variables).map(([key, value]) => String.raw`\set ${key} ${value}`).join('\n');
  fixture.sql(`${settings}\nBEGIN;\n${readFileSync(join(root, 'modules/Apollo/Platform/database/installation-owner.sql'), 'utf8')}\nCOMMIT;`);
  await denied({ ...intent, expected_revision: 7 });
  fixture.sql(`UPDATE apollo_identity_memberships SET branch_id='synthetic-branch' WHERE id='${membership}';`);
  const branchSnapshot = await probe('snapshot');
  await assert.rejects(runOwnerRecovery(fixture.descriptorFile, owner.policyFile, 'authorize', intent));
  assert.deepEqual(await probe('snapshot'), branchSnapshot, 'A branch administrator is not installation owner eligibility');
  fixture.sql(`UPDATE apollo_identity_memberships SET branch_id=NULL WHERE id='${membership}';`);
  assert.deepEqual(await probe('snapshot'), before);
  const extraMembership = randomUUID();
  assert.deepEqual(await probe('extra-administrator', { membership: extraMembership }), { status: 'extra_administrator_created' });
  const twoAdministrators = await probe('snapshot');
  await assert.rejects(runOwnerRecovery(fixture.descriptorFile, owner.policyFile, 'authorize', intent));
  assert.deepEqual(await probe('snapshot'), twoAdministrators, 'A second active administrator must prevent owner rescue');
  fixture.sql(`UPDATE apollo_identity_memberships SET active=false WHERE id='${extraMembership}';`);
  const foreignMembership = randomUUID();
  fixture.sql(`INSERT INTO apollo_identity_memberships (id,user_id,operator_id,profile,package_version,active,starts_at)
    VALUES ('${foreignMembership}',${seeded.user_id},'operator-foreign','sales',1,false,now()-interval '1 day');`);
  const foreignHistory = await probe('snapshot');
  await assert.rejects(runOwnerRecovery(fixture.descriptorFile, owner.policyFile, 'authorize', intent));
  assert.deepEqual(await probe('snapshot'), foreignHistory, 'Historical foreign membership must prevent canonical factor revocation');
  fixture.sql(`DELETE FROM apollo_identity_memberships WHERE id='${foreignMembership}';`);
  const eligible = await probe('snapshot');
  const receipt = await runOwnerRecovery(fixture.descriptorFile, owner.policyFile, 'authorize', intent);
  assert.equal(receipt.status, 'delivered');
  const after = await probe('snapshot'); assert.equal(after.memberships, eligible.memberships); assert.equal(after.password, eligible.password);
  const replay = await runOwnerRecovery(fixture.descriptorFile, owner.policyFile, 'authorize', intent);
  assert.equal(replay.status, 'reconciled'); assert.deepEqual(await probe('snapshot'), after);
  assert.deepEqual(await probe('verify', { policy: owner.policyFile, operation_id: intent.operation_id, password: eligible.password }), { status: 'verified' });
  console.log('Apollo owner executor PostgreSQL composition verified');
} finally { fixture?.close(); owner.close(); }
