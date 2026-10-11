import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { pin } from '../../../scripts/core/runtime.mjs';
import { launchDeploymentHttp } from '../../../scripts/platform/lifecycle/http.mjs';
import { runDeploymentMigrations } from '../../../scripts/platform/lifecycle/migrations.mjs';
import { rollbackDeployment } from '../../../scripts/platform/lifecycle/deploy.mjs';
import { prepareDeployment } from '../../../scripts/platform/runtime-launcher.mjs';

function fixture(t, origin) {
  const parent = realpathSync(tmpdir()); const runtime = mkdtempSync(join(parent, 'apollo-lifecycle-unit-'));
  t.after(() => {
    assert.equal(dirname(realpathSync(runtime)), parent); assert.equal(realpathSync(runtime), runtime);
    rmSync(runtime, { recursive: true });
  });
  for (const part of ['environment', 'storage', 'cache']) mkdirSync(join(runtime, part));
  writeFileSync(join(runtime, 'environment/.env.apollo'), 'SYNTHETIC-NOT-READ');
  const descriptor = { schema_version: 1, operator_id: 'operator-a', installation_id: 'f765b0ed-95fb-4f50-a76a-431bd5a4a12e',
    environment: 'preview', release_sha: 'a'.repeat(40), core_revision: pin, runtime_root: runtime,
    database_name: 'apollo_a', trusted_origin: origin, cookie_name: 'apollo_a', key_reference: 'keyref:operator-a/app-v1' };
  const file = join(runtime, 'deployment.json'); writeFileSync(file, JSON.stringify(descriptor)); return { file, runtime };
}

test('dedicated HTTP launcher rejects remote/TLS/missing-port profiles before any PHP starts', async t => {
  for (const origin of ['https://host.example.invalid', 'https://127.0.0.1:9443', 'http://localhost:8080', 'http://127.0.0.1']) {
    const f = fixture(t, origin);
    await assert.rejects(launchDeploymentHttp(f.file, { systemEnvironment: {} }), { code: 'http_start_failed' });
  }
});

test('launch options and migration/rollback destinations fail closed, expose no supplied private strings', async t => {
  const f = fixture(t, 'http://127.0.0.1:48799');
  for (const readyTimeoutMs of [0, -1, 60001, NaN, '15000']) {
    await assert.rejects(launchDeploymentHttp(f.file, { readyTimeoutMs, systemEnvironment: {} }), error => {
      assert.equal(error.code, 'http_start_failed'); assert.equal(error.stack, undefined); return true;
    });
  }
  assert.throws(() => runDeploymentMigrations(f.file, join(f.runtime, 'SYNTHETIC-SECRET'), {}), { code: 'migrations_failed' });
  assert.throws(() => rollbackDeployment(f.file, 'SYNTHETIC-PRIVATE-REFERENCE', {}), error => {
    assert.equal(error.code, 'rollback_failed'); assert.doesNotMatch(error.message, /SYNTHETIC/); return true;
  });
});

test('logical cache uses shared database; config cache remains installation-private and no fixture override survives', t => {
  const f = fixture(t, 'http://127.0.0.1:48799');
  const { environment } = prepareDeployment(f.file, { APOLLO_AUTH_TEST_ENABLED: '1', DB_PASSWORD: 'SYNTHETIC-SECRET', CACHE_STORE: 'array' });
  assert.equal(environment.CACHE_STORE, 'database');
  assert.equal(environment.APP_CONFIG_CACHE, join(f.runtime, 'cache/config.php'));
  assert.equal(environment.APOLLO_AUTH_TEST_ENABLED, undefined); assert.equal(environment.DB_PASSWORD, undefined);
});
