import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFile, spawnSync } from 'node:child_process';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { php, root, run } from '../../scripts/core/runtime.mjs';
import { verifyRelease } from '../../scripts/platform/lifecycle/release.mjs';
import { prepareDeployment } from '../../scripts/platform/runtime-launcher.mjs';
import { startIdentityMaintenance, runIdentityMaintenance } from '../../scripts/platform/identity-maintenance.mjs';
import { lifecycleSql } from '../platform/lifecycle/fixture.mjs';
import { awaitMaintenanceCycles } from './await-cycles.mjs';

const execute = promisify(execFile);
const [, , mode, owned, container] = process.argv;
assert.ok(['integration', 'runtime'].includes(mode) && owned && container && process.argv.length === 5);
assert.match(container, /^apollo-lifecycle-[a-f0-9-]{36}$/);
assert.ok(basename(owned).startsWith('apollo-maintenance-'));
assert.equal(dirname(owned), realpathSync(tmpdir()));
assert.equal(realpathSync(owned), owned);
const committed = mode === 'runtime';

async function verifyMaintenance() {
  const release = committed ? verifyRelease(run('git', ['rev-parse', 'HEAD'], { cwd: root })) : undefined;
  const descriptorFile = join(owned, 'runtime', 'deployment.json');
  const controlFile = join(owned, 'control.json');
  const fixture = { container, descriptorFile, controlFile,
    descriptor: JSON.parse(readFileSync(descriptorFile, 'utf8')),
    sql: lifecycleSql(container, JSON.parse(readFileSync(controlFile, 'utf8')).password) };
  const { environment } = prepareDeployment(fixture.descriptorFile);
  const releaseOptions = { verifiedReleaseSha: release?.releaseSha ?? fixture.descriptor.release_sha };
  const runPhp = (file, args = [], env = environment) => spawnSync(php, ['-d', 'display_errors=0', '-d', 'log_errors=0',
    join(root, file), ...args], { cwd: root, env, encoding: 'utf8', timeout: 120000, windowsHide: true });
  const migrate = runPhp('modules/Apollo/Platform/src/Runtime/migrate.php', [fixture.controlFile]);
  assert.equal(migrate.status, 0, 'Owned migrations must succeed'); assert.equal(migrate.stderr, '');
  const sql = fixture.sql;
  function seed(id, operator, issued, completed = null) {
    // All values below are synthetic literals or locally generated UUIDs/integers.
    const userId = Number(sql(`INSERT INTO users (name, email, password) VALUES ('Synthetic maintenance',
      'maintenance-${id}@example.test', 'not-a-login-hash') RETURNING id;`).split('\n')[0]);
    assert.ok(Number.isSafeInteger(userId) && userId > 0);
    const instant = issued.toISOString(); const complete = completed ? `'${completed.toISOString()}'` : 'NULL';
    sql(`INSERT INTO apollo_identity_memberships
        (id, user_id, operator_id, profile, package_version, active, starts_at)
        VALUES ('${randomUUID()}', ${userId}, '${operator}', 'reservations', 1, true, '${instant}');
      INSERT INTO apollo_identity_security_events (id, user_id, operator_id, event, occurred_at)
        VALUES ('${randomUUID()}', ${userId}, '${operator}', 'mfa_recovery_authorized', '${instant}');
      INSERT INTO apollo_identity_mfa_recovery_states VALUES (${userId}, 1, true);
      INSERT INTO apollo_identity_mfa_recovery_grants (user_id, revision, operator_id, operation_id,
        fingerprint, reason, evidence_reference, token_hash, issued_at, expires_at, consumed_at,
        actor_kind, owner_principal_id, owner_reference, owner_installation_id)
      VALUES (${userId}, 1, '${operator}', '${randomUUID()}', repeat('a',64), 'synthetic', 'synthetic-reference',
        lpad('${userId}',64,'0'), '${instant}', '${instant}'::timestamptz + interval '600 seconds', '${instant}',
        'local_owner', 'unix:1000', 'synthetic-owner', '${fixture.descriptor.installation_id}');
      INSERT INTO apollo_identity_mfa_recovery_challenges
        (id, user_id, revision, operator_id, session_hash, fingerprint, encrypted_secret, issued_at, expires_at, completed_at)
      VALUES ('${randomUUID()}', ${userId}, 1, '${operator}', repeat('b',64), repeat('c',64), 'synthetic-ciphertext',
        '${instant}', '${instant}'::timestamptz + interval '300 seconds', ${complete});`);
    return userId;
  }
  const present = id => sql(`SELECT encrypted_secret IS NOT NULL FROM apollo_identity_mfa_recovery_challenges WHERE user_id=${id}`) === 't';
  const snapshot = () => sql(`SELECT json_build_object(
    'users', (SELECT json_agg(t ORDER BY id) FROM users t),
    'memberships', (SELECT json_agg(t ORDER BY user_id) FROM apollo_identity_memberships t),
    'states', (SELECT json_agg(t ORDER BY user_id) FROM apollo_identity_mfa_recovery_states t),
    'grants', (SELECT json_agg(t ORDER BY user_id) FROM apollo_identity_mfa_recovery_grants t),
    'audit', (SELECT json_agg(t) FROM apollo_identity_security_events t),
    'challenge_metadata', (SELECT json_agg(to_jsonb(t) - 'encrypted_secret' ORDER BY user_id) FROM apollo_identity_mfa_recovery_challenges t))::text;`);
  const boundary = seed('boundary', 'operator-lifecycle', new Date('2098-12-31T23:55:00Z'));
  const afterBoundary = seed('after-boundary', 'operator-lifecycle', new Date('2098-12-31T23:55:00.001Z'));
  const foreignBoundary = seed('foreign-boundary', 'operator-other', new Date('2098-12-31T23:55:00Z'));
  const beforeBoundary = snapshot();
  const bound = runPhp('tests/maintenance/boundary.php');
  assert.equal(bound.status, 0, 'Boundary test must pass'); assert.equal(bound.stderr, '');
  assert.equal(bound.stdout, 'Apollo maintenance boundary verified.\n');
  assert.equal(present(boundary), false); assert.equal(present(afterBoundary), true); assert.equal(present(foreignBoundary), true);
  assert.ok(snapshot() === beforeBoundary, 'Cleanup must preserve all non-secret state');
  const now = Date.now();
  const expired = seed('expired', 'operator-lifecycle', new Date(now - 3600000));
  const completed = seed('completed', 'operator-lifecycle', new Date(now - 10000), new Date(now - 5000));
  const live = seed('live', 'operator-lifecycle', new Date(now));
  const foreign = seed('foreign', 'operator-other', new Date(now - 3600000));
  const before = snapshot();
  // The binding is read during bootstrap, before the cleanup transaction starts.
  // Hold it in this run's disposable database, not in any developer database.
  const blocker = execute('docker', ['exec', '--user=postgres', fixture.container, 'psql', '--no-psqlrc',
    '--username=postgres', '--dbname=apollo_lifecycle', '--set=ON_ERROR_STOP=1',
    '--command=SET application_name=\'apollo-maintenance-bootstrap-test\'; BEGIN; LOCK TABLE apollo_platform.installation_binding IN ACCESS EXCLUSIVE MODE; SELECT pg_sleep(60); ROLLBACK;'],
  { encoding: 'utf8', windowsHide: true, timeout: 65000, maxBuffer: 1024 }).then(() => 0, () => 1);
  try {
    const until = Date.now() + 10000;
    while (Date.now() < until && sql("SELECT count(*) FROM pg_stat_activity WHERE application_name='apollo-maintenance-bootstrap-test' AND wait_event='PgSleep'") !== '1') await delay(50);
    assert.equal(sql("SELECT count(*) FROM pg_stat_activity WHERE application_name='apollo-maintenance-bootstrap-test' AND wait_event='PgSleep'"), '1');
    const entry = join(root, 'apps/apollo/identity-maintenance.php');
    const probeBootstrapLock = async (script, timeout) => {
      const started = Date.now();
      const blocked = execute(php, ['-d', 'display_errors=0', '-d', 'log_errors=0', script], { cwd: root,
        env: { ...environment, PGOPTIONS: '-c statement_timeout=0 -c lock_timeout=0', PGCONNECT_TIMEOUT: '60' },
        encoding: 'utf8', windowsHide: true, timeout, maxBuffer: 1024 }).then(() => null, error => error);
      try {
        const waiting = "SELECT count(*) FROM pg_stat_activity WHERE usename='lifecycle_runtime' AND wait_event_type='Lock'";
        const observedBy = Date.now() + 4000;
        while (Date.now() < observedBy && sql(waiting) !== '1') await delay(50);
        assert.equal(sql(waiting), '1');
      } catch (error) {
        await blocked;
        throw error;
      }
      return { failure: await blocked, elapsed: Date.now() - started };
    };
    const assertDatabaseTimeout = ({ failure, elapsed }) => {
      assert.ok(failure, 'Blocked bootstrap must fail');
      assert.equal(failure.killed, false, 'PostgreSQL must cancel the lock before the PHP process is killed');
      assert.equal(failure.code, 1);
      assert.equal(failure.stdout, ''); assert.equal(failure.stderr, 'Apollo identity maintenance unavailable.\n');
      assert.ok(elapsed < 12000, 'Bootstrap lock must expire on PostgreSQL before the PHP process deadline');
    };
    assertDatabaseTimeout(await probeBootstrapLock(entry, 20000));
    assert.equal(sql("SELECT count(*) FROM pg_stat_activity WHERE usename='lifecycle_runtime'"), '0');

    // Exercise the same oracle without the fixed libpq startup options in a disposable copy.
    const source = readFileSync(entry, 'utf8');
    const withoutLimits = source.replace(/putenv\('(?:PGOPTIONS|PGCONNECT_TIMEOUT)=[^'\r\n]+'\)/g, 'true');
    const bootstrap = join(root, 'apps/apollo/bootstrap.php').replaceAll('\\', '/').replaceAll("'", "\\'");
    const controlSource = withoutLimits.replace("__DIR__.'/bootstrap.php'", () => `'${bootstrap}'`);
    assert.notEqual(withoutLimits, source);
    assert.notEqual(controlSource, withoutLimits);
    const unlockedOptionsEntry = join(owned, 'maintenance-without-sql-limits.php');
    writeFileSync(unlockedOptionsEntry, controlSource);
    const negativeControl = await probeBootstrapLock(unlockedOptionsEntry, 13000);
    assert.equal(negativeControl.failure?.killed, true);
    assert.throws(() => assertDatabaseTimeout(negativeControl), /PostgreSQL must cancel the lock/);
    console.log('Apollo maintenance SQL timeout negative control rejected');
    assert.equal(present(expired), true, 'Failed bootstrap must never reach secret cleanup');
    assert.equal(snapshot(), before);
  } finally {
    sql("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name='apollo-maintenance-bootstrap-test' AND datname=current_database()");
    assert.equal(await blocker, 1, 'Owned lock connection must retire');
  }
  const directCycle = async (descriptor, { signal } = {}) => {
    // Pre-commit probe of the fixed PHP CLI. Runtime mode exercises the production
    // pass launcher after verifying the committed release at fixture startup.
    const { environment: fresh } = prepareDeployment(descriptor);
    const result = await execute(php, ['-d', 'display_errors=0', '-d', 'log_errors=0',
      join(root, 'apps/apollo/identity-maintenance.php')], {
      cwd: root, env: fresh, encoding: 'utf8', windowsHide: true, timeout: 15000, maxBuffer: 1024, signal,
    });
    assert.equal(result.stdout, 'Apollo identity maintenance completed.\n'); assert.equal(result.stderr, '');
  };
  const actualCycle = committed ? runIdentityMaintenance : directCycle;
  let cycles = 0; let resolveTwo; let rejectTwo;
  const twoCycles = new Promise((resolve, reject) => { resolveTwo = resolve; rejectTwo = reject; });
  const periodic = startIdentityMaintenance(fixture.descriptorFile, { ...releaseOptions, intervalMs: 10,
    onReport: () => {}, runCycle: async (descriptor, options) => {
      await actualCycle(descriptor, options); if (++cycles === 2) resolveTwo();
    } });
  void periodic.stopped.catch(rejectTwo);
  await awaitMaintenanceCycles(periodic, twoCycles);
  assert.equal(cycles, 2); assert.equal(present(expired), false); assert.equal(present(completed), false);
  assert.equal(present(live), true); assert.equal(present(foreign), true);
  assert.ok(snapshot() === before, 'Repeated CLI cycles must preserve permissions, history, pending and grants');
  const denied = runPhp('apps/apollo/identity-maintenance.php', ['--operator=operator-other']);
  assert.equal(denied.status, 1); assert.equal(denied.stdout, ''); assert.equal(denied.stderr, 'Apollo identity maintenance unavailable.\n');
  const noContext = { ...environment }; delete noContext.APOLLO_RUNTIME_CONTEXT;
  assert.equal(runPhp('apps/apollo/identity-maintenance.php', [], noContext).status, 1);
  if (committed) {
    const timed = seed('timeout', 'operator-lifecycle', new Date(now - 3600000));
    sql(`CREATE FUNCTION public.apollo_maintenance_test_delay() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN PERFORM pg_sleep(60); RETURN NEW; END; $$;
      CREATE TRIGGER apollo_maintenance_test_delay BEFORE UPDATE ON apollo_identity_mfa_recovery_challenges
      FOR EACH ROW EXECUTE FUNCTION public.apollo_maintenance_test_delay();`);
    const started = Date.now();
    await assert.rejects(runIdentityMaintenance(fixture.descriptorFile, releaseOptions), { code: 'maintenance_unavailable' });
    assert.ok(Date.now() - started < 25000, 'Blocked SQL must fail within the bounded pass');
    assert.equal(present(timed), true, 'Timed-out transaction must not partially clear ciphertext');
    const cancellation = new AbortController();
    const pending = runIdentityMaintenance(fixture.descriptorFile, { ...releaseOptions, signal: cancellation.signal });
    // Attach before probing: a real early failure must not be an unhandled rejection.
    const rejected = assert.rejects(pending, { code: 'maintenance_unavailable' });
    const until = Date.now() + 8000; let waiting = false;
    while (Date.now() < until) {
      if (sql("SELECT count(*) FROM pg_stat_activity WHERE usename='lifecycle_runtime' AND wait_event='PgSleep'") === '1') {
        waiting = true; break;
      }
      await delay(100);
    }
    cancellation.abort(); await rejected; assert.ok(waiting, 'Cancellation must interrupt an actual active query');
    const retiredBy = Date.now() + 12000;
    while (Date.now() < retiredBy && sql("SELECT count(*) FROM pg_stat_activity WHERE usename='lifecycle_runtime'") !== '0') await delay(100);
    assert.equal(sql("SELECT count(*) FROM pg_stat_activity WHERE usename='lifecycle_runtime'"), '0');
    assert.equal(present(timed), true);
    sql('DROP TRIGGER apollo_maintenance_test_delay ON apollo_identity_mfa_recovery_challenges; DROP FUNCTION public.apollo_maintenance_test_delay();');
    await runIdentityMaintenance(fixture.descriptorFile, releaseOptions); assert.equal(present(timed), false);
  }
  const historicalUser = seed('growth', 'operator-lifecycle', new Date('2000-01-01T00:00:00Z'));
  sql(`INSERT INTO apollo_identity_mfa_recovery_grants
      (user_id, revision, operator_id, operation_id, fingerprint, reason, evidence_reference,
       token_hash, issued_at, expires_at, consumed_at, actor_kind, owner_principal_id, owner_reference, owner_installation_id)
    SELECT ${historicalUser}, n, 'operator-lifecycle', gen_random_uuid(), repeat('a',64), 'synthetic', 'synthetic-growth',
      lpad(n::text,64,'e'), '2000-01-01'::timestamptz, '2000-01-01'::timestamptz + interval '600 seconds',
      '2000-01-01'::timestamptz, 'local_owner', 'unix:1000', 'synthetic-owner', '${fixture.descriptor.installation_id}'
    FROM generate_series(2,50001) n;
    INSERT INTO apollo_identity_mfa_recovery_challenges
      (id, user_id, revision, operator_id, session_hash, fingerprint, encrypted_secret, issued_at, expires_at)
    SELECT gen_random_uuid(), ${historicalUser}, n, 'operator-lifecycle', repeat('b',64), repeat('c',64), NULL,
      '2000-01-01'::timestamptz, '2000-01-01'::timestamptz + interval '300 seconds'
    FROM generate_series(2,50001) n;
    ANALYZE apollo_identity_mfa_recovery_challenges;`);
  const growthSnapshot = () => sql(`SELECT md5(string_agg(to_jsonb(t)::text,'' ORDER BY user_id,revision))
    FROM apollo_identity_mfa_recovery_challenges t`);
  const growthBefore = growthSnapshot();
  const probeGrowth = expected => {
    const probe = runPhp('tests/maintenance/growth.php');
    assert.equal(probe.status, expected ? 0 : 1, expected ? 'Indexed growth oracle must pass' : 'Unindexed negative control must fail');
    assert.equal(probe.stdout, expected ? 'Apollo indexed maintenance growth verified.\n' : '');
    assert.equal(probe.stderr, expected ? '' : 'Synthetic maintenance growth unavailable.\n');
    assert.equal(growthSnapshot(), growthBefore, 'Query-plan measurements must not change challenge data');
  };
  probeGrowth(true);
  // Exact indexes and migration record in this disposable database only.
  sql(`DROP INDEX apollo_mfa_cleanup_completed; DROP INDEX apollo_mfa_cleanup_active_expiry;
    DELETE FROM migrations WHERE migration='2026_10_23_000001_index_mfa_recovery_cleanup';`);
  probeGrowth(false);
  const reapply = runPhp('modules/Apollo/Platform/src/Runtime/migrate.php', [fixture.controlFile]);
  assert.equal(reapply.status, 0); assert.equal(reapply.stderr, '');
  probeGrowth(true);
  // Binding is immutable, even to this synthetic provisioning principal. Change
  // only the owned descriptor to prove that fresh bootstrap rejects the mismatch.
  const afterTamper = seed('tamper', 'operator-lifecycle', new Date(now - 3600000));
  assert.throws(() => sql("UPDATE apollo_platform.installation_binding SET operator_id='operator-other'"));
  writeFileSync(fixture.descriptorFile, JSON.stringify({ ...fixture.descriptor, operator_id: 'operator-other' }));
  await assert.rejects(actualCycle(fixture.descriptorFile));
  assert.equal(present(afterTamper), true); assert.equal(present(foreign), true);
  console.log(committed ? 'Apollo identity maintenance committed runtime verified' : 'Apollo identity maintenance integration verified');
}

await verifyMaintenance();
