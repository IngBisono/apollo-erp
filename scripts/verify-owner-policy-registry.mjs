import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertCheckout, assertCoreComposition, php, root } from './core/runtime.mjs';
import { createBindingCluster, provisionBinding } from './platform/database-binding-fixture.mjs';

assertCheckout(); assertCoreComposition();
const definitionFile = join(root, 'modules/Apollo/Platform/database/installation-owner.sql');
assert.ok(existsSync(definitionFile), 'Owner registration must have explicit control-plane provisioning');
const definition = readFileSync(definitionFile, 'utf8');
let cluster;
try {
  cluster = await createBindingCluster();
  // Acquisition and first provisioning belong to the same cleanup boundary.
  const descriptor = { database_name: 'owner_registry', operator_id: 'operator-owner', installation_id: randomUUID() };
  const own = { ...descriptor, ...provisionBinding(cluster, descriptor) };
  const input = action => JSON.stringify({ ...own, host: '127.0.0.1', port: Number(cluster.port), action }) + '\n';
  const environment = { ...process.env, APOLLO_OWNER_REGISTRY_TEST: cluster.container };
  const command = ['-d', 'display_errors=0', '-d', 'log_errors=0', join(root, 'tests/core/owner-policy-registry.php')];
  const table = 'apollo_platform.installation_owner';
  const variables = { ...descriptor, runtime_role: own.role, principal_id: 'unix:1000', owner_reference: 'synthetic-owner',
    policy_sha256: createHash('sha256').update('synthetic-exact-policy-bytes').digest('hex'),
    registration_id: randomUUID(), registration_reference: 'synthetic-personal-registration' };
  const provision = (overrides = {}, user = {}) => cluster.sql(own.database_name, `BEGIN;\n${definition}\nCOMMIT;`,
    { ...user, variables: { ...variables, ...overrides } });
  const sql = text => cluster.sql(own.database_name, text);
  const snapshot = () => sql(`SELECT row_to_json(r) FROM ${table} r;`);
  function result(child, accepted) {
    assert.equal(child.error, undefined);
    assert.equal(child.signal, null);
    for (const secret of [own.password]) assert.ok(!`${child.stdout}${child.stderr}`.includes(secret));
    assert.equal(child.status, accepted ? 0 : 1, 'Unexpected owner registry outcome');
    assert.equal(child.stderr, accepted ? '' : 'Synthetic owner registry unavailable.\n');
    if (!accepted) assert.equal(child.stdout, '');
    return accepted ? JSON.parse(child.stdout) : null;
  }
  function probe(accepted = true, overrides = {}) {
    return result(spawnSync(php, command, { cwd: root, env: environment, encoding: 'utf8', timeout: 15_000,
      windowsHide: true, maxBuffer: 16 * 1024, input: JSON.stringify({ ...JSON.parse(input('read')), ...overrides }) + '\n' }), accepted);
  }
  // This is the same real PDO/capability before and after a control-plane ACL drift.
  async function revalidate(mutate) {
    const child = spawn(php, command, { cwd: root, env: environment, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = ''; let stderr = ''; let failure; let changed = false;
    const timer = setTimeout(() => { failure = new Error('Owner registry revalidation timed out'); child.kill(); }, 15_000);
    child.stdin.on('error', error => { failure ??= error; });
    child.stdout.on('data', chunk => {
      stdout += chunk;
      if (stdout.length > 16 * 1024) { failure = new Error('Unexpected registry output'); child.kill(); }
      if (!changed && stdout === 'READY\n') {
        changed = true;
        try { mutate(); child.stdin.end('continue\n'); }
        catch (error) { failure = error; child.kill(); }
      }
    });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.once('error', error => { failure = error; });
    child.stdin.write(input('revalidate'));
    const status = await new Promise(resolve => child.once('close', (status, signal) => resolve({ status, signal })));
    clearTimeout(timer);
    assert.equal(failure, undefined);
    assert.equal(changed, true, 'First verification must succeed before drift');
    result({ ...status, stdout: stdout.replace(/^READY\n/, ''), stderr }, false);
  }
  probe(false); // Optional capability unavailable, not an assumed owner.
  assert.equal(sql("SELECT count(*) FROM pg_tables WHERE schemaname='apollo_platform' AND tablename='installation_owner';"), '0');
  assert.throws(() => provision({}, { user: own.role, password: own.password }), /Synthetic database control failed/);
  assert.equal(sql("SELECT count(*) FROM pg_tables WHERE schemaname='apollo_platform' AND tablename='installation_owner';"), '0');
  assert.throws(() => provision({ operator_id: 'operator-foreign' }), /Synthetic database control failed/);
  assert.throws(() => provision({ installation_id: randomUUID() }), /Synthetic database control failed/);
  for (const invalid of [{ principal_id: 'unix:4294967296' }, { principal_id: 'unix:01' },
    { principal_id: 'windows:S-1-281474976710656-1' }, { principal_id: 'windows:S-1-5-4294967296' },
    { principal_id: 'windows:S-1-5' }, { owner_reference: '' }, { owner_reference: 'x'.repeat(201) },
    { registration_reference: ' padded ' }, { policy_sha256: 'F'.repeat(64) }]) {
    assert.throws(() => provision(invalid), /Synthetic database control failed/);
    assert.equal(sql("SELECT count(*) FROM pg_tables WHERE schemaname='apollo_platform' AND tablename='installation_owner';"), '0');
  }
  provision();
  const expected = { operatorId: own.operator_id, installationId: own.installation_id,
    principalId: variables.principal_id, ownerReference: variables.owner_reference,
    policySha256: variables.policy_sha256, registrationId: variables.registration_id };
  assert.deepEqual(probe(), expected);
  const original = snapshot();
  provision(); assert.equal(snapshot(), original, 'Identical registration preserves its original timestamp');
  for (const changes of [{ principal_id: 'unix:1001' }, { owner_reference: 'another-owner' },
    { policy_sha256: 'f'.repeat(64) }, { registration_id: randomUUID() }, { registration_reference: 'changed-constance' }]) {
    assert.throws(() => provision(changes), /Synthetic database control failed/);
    assert.equal(snapshot(), original);
  }
  const credentials = { user: own.role, password: own.password };
  assert.equal(cluster.sql(own.database_name, `SELECT principal_id FROM ${table};`, credentials), variables.principal_id);
  for (const attempt of [`UPDATE ${table} SET principal_id='unix:1001';`, `DELETE FROM ${table};`, `TRUNCATE ${table};`,
    `INSERT INTO ${table} SELECT * FROM ${table};`, `ALTER TABLE ${table} DISABLE TRIGGER ALL;`, `DROP TABLE ${table};`,
    'CREATE TABLE apollo_platform.forged_owner (id integer);']) {
    assert.throws(() => cluster.sql(own.database_name, attempt, credentials), /Synthetic database control failed/);
  }
  for (const attempt of [`UPDATE ${table} SET principal_id='unix:1001';`, `DELETE FROM ${table};`, `TRUNCATE ${table};`]) {
    assert.throws(() => sql(attempt), /Synthetic database control failed/);
  }
  for (const [grant, revoke] of [
    [`GRANT UPDATE ON ${table} TO ${own.role};`, `REVOKE UPDATE ON ${table} FROM ${own.role};`],
    [`GRANT UPDATE(principal_id) ON ${table} TO ${own.role};`, `REVOKE UPDATE(principal_id) ON ${table} FROM ${own.role};`],
    [`GRANT INSERT(principal_id) ON ${table} TO ${own.role};`, `REVOKE INSERT(principal_id) ON ${table} FROM ${own.role};`],
    [`GRANT REFERENCES(principal_id) ON ${table} TO ${own.role};`, `REVOKE REFERENCES(principal_id) ON ${table} FROM ${own.role};`],
    [`GRANT DELETE ON ${table} TO PUBLIC;`, `REVOKE DELETE ON ${table} FROM PUBLIC;`],
    [`REVOKE SELECT ON ${table} FROM ${own.role};`, `GRANT SELECT ON ${table} TO ${own.role};`],
  ]) {
    await revalidate(() => sql(grant));
    sql(revoke); assert.deepEqual(probe(), expected);
  }
  probe(false, { operator_id: 'operator-foreign' });
  probe(false, { installation_id: randomUUID() });
  sql(`ALTER TABLE ${table} OWNER TO ${own.role};`); probe(false);
  // Changing ownership consumes the former owner's explicit table ACL. Restore
  // the original read-only fixture grant, not broader application privileges.
  sql(`ALTER TABLE ${table} OWNER TO postgres; GRANT SELECT ON ${table} TO ${own.role};`);
  assert.deepEqual(probe(), expected);
  // Control-plane corruption must be rejected, not accepted from cached metadata.
  await revalidate(() => sql(`ALTER TABLE ${table} DISABLE TRIGGER ALL;
    UPDATE ${table} SET installation_id='${randomUUID()}';`));
  sql(`UPDATE ${table} SET installation_id='${own.installation_id}'; ALTER TABLE ${table} ENABLE TRIGGER ALL;`);
  assert.equal(snapshot(), original);
  sql(`ALTER TABLE ${table} RENAME TO installation_owner_saved;
    CREATE VIEW ${table} AS SELECT * FROM apollo_platform.installation_owner_saved;
    GRANT SELECT ON ${table} TO ${own.role};`);
  probe(false);
  sql(`DROP VIEW ${table}; ALTER TABLE apollo_platform.installation_owner_saved RENAME TO installation_owner;`);
  assert.deepEqual(probe(), expected);
  assert.equal(snapshot(), original);
  assertCoreComposition();
  console.log('Apollo owner policy registry verified');
} finally { cluster?.close(); }
