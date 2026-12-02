import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { assertCheckout, assertCoreComposition, php, root, run } from './core/runtime.mjs';
import { createBackupControl } from './platform/backup/control.mjs';
import { backupOperator, restoreOperator } from './platform/backup/operator.mjs';
import { runDeploymentMigrations } from './platform/lifecycle/migrations.mjs';
import { verifyRelease } from './platform/lifecycle/release.mjs';
import { prepareDeployment, runDeploymentCommand } from './platform/runtime-launcher.mjs';
import { i21Fixture } from '../tests/platform/backup/postgres-fixture.mjs';
import { runIdentityFixture } from '../tests/platform/lifecycle/identity.mjs';

// Real disposable clusters only. Never accept database coordinates from a caller.
verifyRelease(run('git', ['rev-parse', 'HEAD'], { cwd: root })); assertCheckout(); assertCoreComposition();
const parent = realpathSync(tmpdir()); const owned = mkdtempSync(join(parent, 'apollo-i21-backup-recovery-'));
const key = randomBytes(32); let source; let target; let driftTarget; let stage = 'provision'; let failure;
const hash = value => createHash('sha256').update(value).digest('hex');
const empty = f => f.sql("SELECT count(*) FROM pg_namespace WHERE nspname='apollo_platform'") === '0';
const runtimeOffline = f => assert.equal(f.sql("SELECT rolcanlogin FROM pg_roles WHERE rolname='i21_runtime'"), 'f');
const snapshot = f => {
  const tables = f.sql("SELECT quote_ident(n.nspname)||'.'||quote_ident(c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','apollo_platform') AND c.relkind IN ('r','p') ORDER BY 1").split(/\r?\n/);
  return tables.map(table => [table, hash(f.sql(`SELECT coalesce(jsonb_agg(value ORDER BY value::text),'[]'::jsonb)::text FROM (SELECT to_jsonb(t) AS value FROM ${table} t) q`))]);
};
function canonical(f, action) {
  const { environment } = prepareDeployment(f.descriptorFile);
  const result = spawnSync(php, ['-d', 'display_errors=0', '-d', 'log_errors=0',
    join(root, 'tests/platform/backup/canonical-data.php'), action], {
    cwd: root, env: environment, windowsHide: true, timeout: 45000, maxBuffer: 8192, encoding: 'utf8',
  });
  assert.ok(!result.error && result.status === 0 && result.signal === null && result.stderr === '' &&
    result.stdout === 'Apollo canonical backup data verified\n', 'Canonical encrypted backup fixture failed');
}
function control(f) { return createBackupControl({ descriptorFile: f.descriptorFile, controlFile: f.controlFile, container: f.container }); }
function pristine(f) {
  assert.ok(empty(f)); runtimeOffline(f);
  for (const part of ['private', 'public']) assert.deepEqual(readdirSync(join(f.runtime, 'storage/app', part)), []);
}
try {
  for (const name of ['source', 'target']) mkdirSync(join(owned, name));
  source = await i21Fixture(join(owned, 'source'));
  target = await i21Fixture(join(owned, 'target'));
  stage = 'migrate-canonical';
  runDeploymentMigrations(source.descriptorFile, source.controlFile);
  await runIdentityFixture(source.descriptorFile, 'canonical-user.php'); canonical(source, 'seed');
  const originalEnvironment = readFileSync(join(target.runtime, 'environment/.env.apollo'), 'utf8');
  const targetEnvironment = originalEnvironment.replace(/^APP_KEY=.*$/m, `APP_KEY=${source.secrets[0]}`);
  writeFileSync(join(target.runtime, 'environment/.env.apollo'), targetEnvironment);
  const descriptor = { ...target.descriptor, installation_id: source.descriptor.installation_id };
  writeFileSync(target.descriptorFile, JSON.stringify(descriptor));
  // Drop only the binding created by our disposable fixture, never an external DB.
  target.sql('DROP SCHEMA apollo_platform CASCADE; ALTER ROLE i21_runtime NOLOGIN;');
  source.sql('ALTER ROLE i21_runtime NOLOGIN;'); runtimeOffline(source); pristine(target);
  const sourceControl = control(source); let targetControl = control(target);
  const privateFile = join(source.runtime, 'storage/app/private/passenger.txt');
  const publicFile = join(source.runtime, 'storage/app/public/brand.txt');
  writeFileSync(privateFile, 'Synthetic passenger private document'); writeFileSync(publicFile, 'Synthetic operator asset');
  const databaseBefore = snapshot(source);
  const archive = join(owned, 'snapshot'); const backupWork = join(owned, 'backup-work');
  const restoreWork = join(owned, 'restore-work');
  stage = 'offline-source-policy';
  source.sql('ALTER ROLE i21_runtime LOGIN;');
  await assert.rejects(backupOperator({ control: sourceControl, key, directory: archive, workDirectory: backupWork }), { code: 'backup_unavailable' });
  assert.equal(existsSync(archive), false); source.sql('ALTER ROLE i21_runtime NOLOGIN;');
  stage = 'real-dump-encryption';
  const backed = await backupOperator({ control: sourceControl, key, directory: archive, workDirectory: backupWork });
  assert.equal(backed.file_count, 3); assert.equal(existsSync(backupWork), false);
  const options = () => ({ control: targetControl, key, directory: archive, workDirectory: restoreWork });
  stage = 'foreign-and-corrupt-rejection';
  await assert.rejects(restoreOperator({ ...options(), key: randomBytes(32) }), { code: 'backup_unavailable' }); pristine(target);
  stage = 'stale-control-descriptor-rejection';
  // Keep the already-created control: it must not keep trusting a cached
  // descriptor after an on-disk identity change. No SQL or files may be restored.
  writeFileSync(target.descriptorFile, JSON.stringify({ ...descriptor, key_reference: 'keyref:operator-a/changed' }));
  await assert.rejects(restoreOperator(options()), { code: 'backup_unavailable' }); pristine(target);
  writeFileSync(target.descriptorFile, JSON.stringify(descriptor));
  stage = 'foreign-and-corrupt-rejection';
  for (const changed of [{ operator_id: 'operator-foreign' }, { installation_id: source.descriptor.installation_id.replace(/^./, source.descriptor.installation_id[0] === 'a' ? 'b' : 'a') }, { environment: 'staging' }]) {
    writeFileSync(target.descriptorFile, JSON.stringify({ ...descriptor, ...changed })); targetControl = control(target);
    await assert.rejects(restoreOperator(options()), { code: 'backup_unavailable' }); pristine(target);
  }
  writeFileSync(target.descriptorFile, JSON.stringify(descriptor)); targetControl = control(target);
  writeFileSync(join(target.runtime, 'environment/.env.apollo'), originalEnvironment);
  await assert.rejects(restoreOperator(options()), { code: 'backup_unavailable' }); pristine(target);
  writeFileSync(join(target.runtime, 'environment/.env.apollo'), targetEnvironment);
  const ciphertextPath = join(archive, '00001.enc'); const ciphertext = readFileSync(ciphertextPath);
  writeFileSync(ciphertextPath, ciphertext.subarray(0, ciphertext.length - 1));
  await assert.rejects(restoreOperator(options()), { code: 'backup_unavailable' }); pristine(target);
  writeFileSync(ciphertextPath, ciphertext);
  stage = 'nonempty-destination-rejection';
  target.sql('CREATE TABLE public.synthetic_existing (value text); INSERT INTO public.synthetic_existing VALUES (\'keep\');');
  await assert.rejects(restoreOperator(options()), { code: 'backup_unavailable' });
  assert.equal(target.sql('SELECT value FROM public.synthetic_existing'), 'keep'); target.sql('DROP TABLE public.synthetic_existing;');
  const existing = join(target.runtime, 'storage/app/private/existing.txt'); writeFileSync(existing, 'keep');
  await assert.rejects(restoreOperator(options()), { code: 'backup_unavailable' }); assert.equal(readFileSync(existing, 'utf8'), 'keep');
  // Exact synthetic marker removal through the test's owned hierarchy.
  const { unlinkSync } = await import('node:fs'); unlinkSync(existing); pristine(target);
  stage = 'reserved-prefix-and-runtime-connect-rejection';
  // `_` is a LIKE wildcard: a populated pgx_* schema is user data, not a reserved pg_ schema.
  target.sql('CREATE SCHEMA pgx_finance; CREATE TABLE pgx_finance.ledger (value text);');
  await assert.rejects(restoreOperator(options()), { code: 'backup_unavailable' });
  target.sql('DROP SCHEMA pgx_finance CASCADE;'); pristine(target);
  // Without CONNECT on its own database the runtime could not start once LOGIN is re-enabled.
  target.sql('REVOKE CONNECT ON DATABASE apollo_i21 FROM i21_runtime;');
  await assert.rejects(restoreOperator(options()), { code: 'backup_unavailable' }); pristine(target);
  target.sql('GRANT CONNECT ON DATABASE apollo_i21 TO i21_runtime;'); pristine(target);
  stage = 'atomic-restore-postcondition';
  source.sql('GRANT UPDATE ON apollo_platform.installation_binding TO i21_runtime;');
  const unsafeArchive = join(owned, 'unsafe-snapshot');
  await backupOperator({ control: sourceControl, key, directory: unsafeArchive, workDirectory: backupWork });
  source.sql('REVOKE UPDATE ON apollo_platform.installation_binding FROM i21_runtime;');
  await assert.rejects(restoreOperator({ ...options(), directory: unsafeArchive }), { code: 'backup_unavailable' }); pristine(target);
  assert.equal(existsSync(restoreWork), false);
  stage = 'real-recovery';
  const recovered = await restoreOperator(options()); assert.equal(recovered.status, 'restored-offline');
  assert.equal(recovered.snapshot_id, backed.snapshot_id); assert.equal(existsSync(restoreWork), false); runtimeOffline(target);
  assert.deepEqual(snapshot(target), databaseBefore); assert.deepEqual(snapshot(source), databaseBefore);
  for (const name of ['private/passenger.txt', 'public/brand.txt']) {
    assert.deepEqual(readFileSync(join(target.runtime, 'storage/app', name)), readFileSync(join(source.runtime, 'storage/app', name)));
  }
  stage = 'recovered-canonical-key-and-privileges';
  // Synthetic verification only: no HTTP listener/worker is ever started. Return
  // the role offline even if validation fails. Production activation is separate.
  target.sql('ALTER ROLE i21_runtime LOGIN;');
  try { runDeploymentCommand(target.descriptorFile, 'apollo:about'); canonical(target, 'verify'); }
  finally { target.sql('ALTER ROLE i21_runtime NOLOGIN;'); }
  runtimeOffline(target);
  assert.equal(target.sql("SELECT has_table_privilege('i21_runtime','apollo_platform.installation_binding','SELECT') AND NOT has_table_privilege('i21_runtime','apollo_platform.installation_binding','INSERT,UPDATE,DELETE,TRUNCATE') AND NOT has_database_privilege('i21_runtime','postgres','CONNECT')"), 't');
  assert.equal(target.sql("SELECT last_value FROM users_id_seq"), source.sql("SELECT last_value FROM users_id_seq"));
  stage = 'postcommit-key-drift';
  mkdirSync(join(owned, 'drift-target'));
  driftTarget = await i21Fixture(join(owned, 'drift-target'));
  const driftEnvironmentFile = join(driftTarget.runtime, 'environment/.env.apollo');
  const driftEnvironment = readFileSync(driftEnvironmentFile, 'utf8').replace(/^APP_KEY=.*$/m, `APP_KEY=${source.secrets[0]}`);
  writeFileSync(driftEnvironmentFile, driftEnvironment);
  writeFileSync(driftTarget.descriptorFile, JSON.stringify({ ...driftTarget.descriptor, installation_id: source.descriptor.installation_id }));
  driftTarget.sql('DROP SCHEMA apollo_platform CASCADE; ALTER ROLE i21_runtime NOLOGIN;');
  pristine(driftTarget);
  const driftControl = control(driftTarget);
  const changedKey = `base64:${randomBytes(32).toString('base64')}`;
  const changingControl = { ...driftControl, async restore(path) {
    await driftControl.restore(path);
    writeFileSync(driftEnvironmentFile, driftEnvironment.replace(/^APP_KEY=.*$/m, `APP_KEY=${changedKey}`));
  } };
  await assert.rejects(restoreOperator({ control: changingControl, key, directory: archive, workDirectory: restoreWork }),
    { code: 'backup_recovery_uncertain' });
  runtimeOffline(driftTarget);
  assert.deepEqual(snapshot(driftTarget), databaseBefore);
  assert.deepEqual(readFileSync(join(driftTarget.runtime, 'storage/app/private/passenger.txt')), readFileSync(privateFile));
  assert.equal(existsSync(restoreWork), false);
} catch { failure = new Error(`Apollo operator backup recovery failed at ${stage}.`); }
finally {
  key.fill(0);
  for (const f of [driftTarget, target, source]) { try { await f?.close(); } catch { failure = new Error('Apollo backup fixture container cleanup failed.'); } }
  try {
    assert.equal(dirname(owned), parent); assert.match(basename(owned), /^apollo-i21-backup-recovery-[A-Za-z0-9]+$/); assert.equal(realpathSync(owned), owned);
    rmSync(owned, { recursive: true, force: false });
  } catch { failure = new Error('Apollo backup fixture file cleanup failed.'); }
}
if (failure) throw failure;
console.log('Apollo operator backup recovery verified');
