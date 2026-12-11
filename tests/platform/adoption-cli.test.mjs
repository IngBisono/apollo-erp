import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { root } from '../../scripts/core/runtime.mjs';
import { adoptInstallation } from '../../scripts/platform/adoption/adopt.mjs';
import { safeAdoptionErrorCode } from '../../scripts/platform/adoption/cli.mjs';
import { rollbackAdoption } from '../../scripts/platform/adoption/rollback.mjs';
import { twoAccountProfileEnabled } from '../../scripts/platform/runtime-launcher.mjs';
import { profileFailure } from '../../scripts/platform/systemd-profile.mjs';

const cli = join(root, 'scripts/platform/adoption/cli.mjs');

test('adoption CLI validates arguments and descriptors with twoAccountProfileEnabled() enabled', async t => {
  assert.equal(twoAccountProfileEnabled(), true);

  const parent = realpathSync(tmpdir());
  const dir = mkdtempSync(join(parent, 'apollo-adopt-cli-test-'));
  t.after(() => {
    assert.equal(dirname(dir), parent);
    rmSync(dir, { recursive: true, force: true });
  });

  const descriptorFile = join(dir, 'deployment.json');
  const controlFile = join(dir, 'control.json');
  writeFileSync(descriptorFile, '{}');
  writeFileSync(controlFile, '{}');
  const operationId = '12345678-0000-4000-8000-000000000001';

  await assert.rejects(
    () => adoptInstallation({ descriptorFile, controlFile, operationId, legacyRoot: dir }),
    error => error.code === 'descriptor_invalid',
  );
  await assert.rejects(
    () => rollbackAdoption({ descriptorFile, controlFile, operationId, legacyRoot: dir }),
    error => error.code === 'descriptor_invalid',
  );

  const missingArgs = spawnSync(process.execPath, [cli, 'adopt'], { encoding: 'utf8' });
  assert.equal(missingArgs.status, 1);
  assert.equal(missingArgs.stderr.trim(), 'unit_invalid');

  const wrongSubcommand = spawnSync(process.execPath, [cli, 'other', descriptorFile, controlFile, operationId, dir], { encoding: 'utf8' });
  assert.equal(wrongSubcommand.status, 1);
  assert.equal(wrongSubcommand.stderr.trim(), 'unit_invalid');

  const badOperationId = spawnSync(process.execPath, [cli, 'adopt', descriptorFile, controlFile, 'not-a-uuid', dir], { encoding: 'utf8' });
  assert.equal(badOperationId.status, 1);
  assert.equal(badOperationId.stdout, '');
  assert.equal(badOperationId.stderr.trim(), 'unit_invalid');

  const invalidAdopt = spawnSync(process.execPath, [cli, 'adopt', descriptorFile, controlFile, operationId, dir], { encoding: 'utf8' });
  assert.equal(invalidAdopt.status, 1);
  assert.equal(invalidAdopt.stdout, '');
  assert.equal(invalidAdopt.stderr.trim(), 'descriptor_invalid');

  const invalidRollback = spawnSync(process.execPath, [cli, 'rollback', descriptorFile, controlFile, operationId, dir], { encoding: 'utf8' });
  assert.equal(invalidRollback.status, 1);
  assert.equal(invalidRollback.stdout, '');
  assert.equal(invalidRollback.stderr.trim(), 'descriptor_invalid');

  assert.equal(safeAdoptionErrorCode(profileFailure('adoption_sql_not_offline')), 'adoption_sql_not_offline');
  assert.equal(safeAdoptionErrorCode(Object.assign(new Error('secret'), { code: 'principal_metadata' })), 'principal_metadata');
  assert.equal(safeAdoptionErrorCode(new Error('raw error with /secret/path')), 'adoption_unavailable');
});
