// Synthetic control-plane probe only; not a deployed release or complete M1 acceptance.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { assertCheckout, assertCoreComposition, php, root } from '../../scripts/core/runtime.mjs';
import { prepareDeployment } from '../../scripts/platform/runtime-launcher.mjs';
import { lifecycleFixture } from '../platform/lifecycle/fixture.mjs';

assertCheckout(); assertCoreComposition();
const parent = realpathSync(tmpdir());
const owned = mkdtempSync(join(parent, 'apollo-mfa-runtime-'));
let fixture;
try {
  fixture = await lifecycleFixture(owned, 'http://127.0.0.1:59843');
  const { environment } = prepareDeployment(fixture.descriptorFile);
  const command = spawnSync(php, ['-d', 'display_errors=0', '-d', 'log_errors=0',
    join(root, 'modules/Apollo/Platform/src/Runtime/migrate.php'), fixture.controlFile], {
    cwd: root, env: environment, encoding: 'utf8', timeout: 120000, windowsHide: true,
  });
  assert.equal(command.error, undefined); assert.equal(command.status, 0);
  assert.equal(command.stderr, ''); assert.equal(command.stdout, 'Apollo deployment migrations completed.\n');
  assert.ok(fixture.secrets.every(secret => !`${command.stdout}${command.stderr}`.includes(secret)));
  assert.equal(fixture.sql("SELECT count(*) FROM migrations WHERE migration = '2026_10_12_000001_create_mfa_recovery_challenges'"), '1');
  assert.equal(fixture.sql("SELECT count(*) FROM migrations WHERE migration = '2026_10_12_000002_add_mfa_recovery_attempt_budget'"), '1');
  const budgetColumn = JSON.parse(fixture.sql("SELECT json_build_object('type', data_type, 'default', column_default)::text FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'apollo_identity_mfa_recovery_challenges' AND column_name = 'attempts'"));
  const isZeroDefault = value => /^(?:0|'0'::smallint)$/.test(value);
  assert.equal(isZeroDefault('1'), false); assert.equal(isZeroDefault("'1'::smallint"), false);
  assert.equal(budgetColumn.type, 'smallint'); assert.ok(isZeroDefault(budgetColumn.default));
  for (const privilege of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
    assert.equal(fixture.sql(`SELECT has_table_privilege('lifecycle_runtime', 'public.apollo_identity_mfa_recovery_challenges', '${privilege}')`), 't');
  }
  assert.equal(fixture.sql("SET ROLE lifecycle_runtime; SELECT count(*) FROM apollo_identity_mfa_recovery_challenges;"), 'SET\n0');
  assert.equal(fixture.sql("SELECT has_table_privilege('lifecycle_runtime', 'public.migrations', 'UPDATE')"), 'f');
  assert.equal(fixture.sql("SELECT has_schema_privilege('lifecycle_runtime', 'public', 'CREATE')"), 'f');
  assert.equal(fixture.sql("SELECT has_schema_privilege('postgres', 'public', 'CREATE')"), 't');
  // Positive control reaches the same schema; the runtime role then fails DDL there.
  fixture.sql('CREATE TABLE public.apollo_mfa_ddl_control (id integer); DROP TABLE public.apollo_mfa_ddl_control;');
  assert.throws(() => fixture.sql('SET ROLE lifecycle_runtime; CREATE TABLE public.apollo_mfa_ddl_denied (id integer);'));
  assert.equal(fixture.sql("SELECT count(*) FROM pg_tables WHERE schemaname = 'public' AND tablename = 'apollo_mfa_ddl_denied'"), '0');
  assert.equal(fixture.sql("SELECT rolsuper OR rolcreatedb OR rolcreaterole OR rolbypassrls FROM pg_roles WHERE rolname = 'lifecycle_runtime'"), 'f');
  console.log('Apollo recovery challenge dedicated runtime permissions verified');
} finally {
  try { fixture?.close(); } finally {
    assert.equal(dirname(realpathSync(owned)), parent); assert.equal(realpathSync(owned), owned);
    rmSync(owned, { recursive: true });
  }
}
