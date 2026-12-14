import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { root } from '../../scripts/core/runtime.mjs';
import { adoptInstallation, assertSupportedHttpOrigin, expectedHostExecMap, expectedHttpLauncherArgv, verifyHttpLauncher } from '../../scripts/platform/adoption/adopt.mjs';
import { readRequiredRuntimeDirectories, requiredStorageSubdirectories } from '../../scripts/platform/adoption/runtime-directories.mjs';
import { parseAdoptionCliArgs, safeAdoptionErrorCode } from '../../scripts/platform/adoption/cli.mjs';
import { rollbackAdoption } from '../../scripts/platform/adoption/rollback.mjs';
import { twoAccountProfileEnabled } from '../../scripts/platform/runtime-launcher.mjs';
import { profileFailure, visibleToUnits } from '../../scripts/platform/systemd-profile.mjs';

const cli = join(root, 'scripts/platform/adoption/cli.mjs');

test('adoption CLI runs under twoAccountProfileEnabled() === true and validates arguments', async t => {
  assert.equal(twoAccountProfileEnabled(), true);

  const parent = realpathSync(tmpdir());
  const dir = mkdtempSync(join(parent, 'apollo-adopt-cli-test-'));
  t.after(() => {
    assert.equal(dirname(dir), parent);
    rmSync(dir, { recursive: true, force: true });
  });

  const descriptorFile = join(dir, 'deployment.json');
  const controlFile = join(dir, 'control.json');
  const quarantine = join(dir, 'quarantine');
  const backupRoot = join(dir, 'backup');
  writeFileSync(descriptorFile, '{}');
  writeFileSync(controlFile, '{}');
  const operationId = '12345678-0000-4000-8000-000000000001';

  await assert.rejects(
    () => adoptInstallation({ descriptorFile, controlFile, operationId, legacyRoot: dir }),
    error => error.code === 'descriptor_invalid',
  );
  await assert.rejects(
    () => adoptInstallation({ descriptorFile, controlFile, operationId, mode: 'in-place', quarantine, backupRoot }),
    error => error.code === 'descriptor_invalid',
  );
  await assert.rejects(
    () => rollbackAdoption({ descriptorFile, controlFile, operationId, legacyRoot: dir }),
    error => error.code === 'descriptor_invalid',
  );
  await assert.rejects(
    () => rollbackAdoption({ descriptorFile, controlFile, operationId, mode: 'in-place', quarantine, backupRoot }),
    error => error.code === 'descriptor_invalid',
  );

  assert.deepEqual(
    parseAdoptionCliArgs(['node', cli, 'adopt', descriptorFile, controlFile, operationId, dir]),
    { command: 'adopt', descriptorFile, controlFile, operationId, mode: 'new-tree', legacyRoot: dir },
  );
  assert.deepEqual(
    parseAdoptionCliArgs(['node', cli, 'adopt', descriptorFile, controlFile, operationId, '--new-tree', dir]),
    { command: 'adopt', descriptorFile, controlFile, operationId, mode: 'new-tree', legacyRoot: dir },
  );
  assert.deepEqual(
    parseAdoptionCliArgs(['node', cli, 'adopt', descriptorFile, controlFile, operationId, '--in-place', quarantine, backupRoot]),
    { command: 'adopt', descriptorFile, controlFile, operationId, mode: 'in-place', quarantine, backupRoot },
  );
  assert.deepEqual(
    parseAdoptionCliArgs(['node', cli, 'rollback', descriptorFile, controlFile, operationId, '--in-place', quarantine, backupRoot]),
    { command: 'rollback', descriptorFile, controlFile, operationId, mode: 'in-place', quarantine, backupRoot },
  );
  assert.equal(
    parseAdoptionCliArgs(['node', cli, 'adopt', descriptorFile, controlFile, operationId, '--in-place', quarantine]),
    null,
  );
  assert.equal(
    parseAdoptionCliArgs(['node', cli, 'adopt', descriptorFile, controlFile, operationId, '--unknown', dir]),
    null,
  );

  const missingArgs = spawnSync(process.execPath, [cli, 'adopt'], { encoding: 'utf8' });
  assert.equal(missingArgs.status, 1);
  assert.equal(missingArgs.stderr.trim(), 'unit_invalid');

  const incompleteInPlace = spawnSync(
    process.execPath,
    [cli, 'adopt', descriptorFile, controlFile, operationId, '--in-place', quarantine],
    { encoding: 'utf8' },
  );
  assert.equal(incompleteInPlace.status, 1);
  assert.equal(incompleteInPlace.stderr.trim(), 'unit_invalid');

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

  const invalidInPlaceAdopt = spawnSync(
    process.execPath,
    [cli, 'adopt', descriptorFile, controlFile, operationId, '--in-place', quarantine, backupRoot],
    { encoding: 'utf8' },
  );
  assert.equal(invalidInPlaceAdopt.status, 1);
  assert.equal(invalidInPlaceAdopt.stdout, '');
  assert.equal(invalidInPlaceAdopt.stderr.trim(), 'descriptor_invalid');

  const invalidRollback = spawnSync(process.execPath, [cli, 'rollback', descriptorFile, controlFile, operationId, dir], { encoding: 'utf8' });
  assert.equal(invalidRollback.status, 1);
  assert.equal(invalidRollback.stdout, '');
  assert.equal(invalidRollback.stderr.trim(), 'descriptor_invalid');

  const invalidInPlaceRollback = spawnSync(
    process.execPath,
    [cli, 'rollback', descriptorFile, controlFile, operationId, '--in-place', quarantine, backupRoot],
    { encoding: 'utf8' },
  );
  assert.equal(invalidInPlaceRollback.status, 1);
  assert.equal(invalidInPlaceRollback.stdout, '');
  assert.equal(invalidInPlaceRollback.stderr.trim(), 'descriptor_invalid');

  assert.equal(safeAdoptionErrorCode(profileFailure('adoption_sql_not_offline')), 'adoption_sql_not_offline');
  assert.equal(safeAdoptionErrorCode(profileFailure('adoption_cross_mount')), 'adoption_cross_mount');
  assert.equal(safeAdoptionErrorCode(profileFailure('adoption_port_unavailable')), 'adoption_port_unavailable');
  assert.equal(safeAdoptionErrorCode(Object.assign(new Error('secret'), { code: 'principal_metadata' })), 'principal_metadata');
  assert.equal(safeAdoptionErrorCode(new Error('raw error with /secret/path')), 'adoption_unavailable');

  assert.throws(() => visibleToUnits('/home/ctl/release'), { code: 'runtime_root_hidden' });
  const expectedMap = expectedHostExecMap(root);
  assert.deepEqual(expectedMap.worker.slice(-1), [join(root, 'apps/apollo/deployment-worker.php')]);
  assert.deepEqual(expectedMap.observe_evaluate.slice(-3), [join(root, 'apps/apollo/deployment-console.php'), 'apollo:observe', '--evaluate']);

  assert.equal(assertSupportedHttpOrigin({ trusted_origin: 'http://127.0.0.1:8080' }), 8080);
  for (const origin of ['http://localhost:8080', 'https://apollo.example.invalid', 'http://127.0.0.1', 'http://[::1]:8080']) {
    assert.throws(() => assertSupportedHttpOrigin({ trusted_origin: origin }), { code: 'unit_invalid' });
  }
  const validHost = { exec: { http: expectedHttpLauncherArgv(root) } };
  assert.doesNotThrow(() => verifyHttpLauncher({ trusted_origin: 'http://127.0.0.1:8080' }, validHost, root));
  assert.throws(
    () => verifyHttpLauncher(
      { trusted_origin: 'http://127.0.0.1:8080' },
      {
        exec: {
          http: ['/usr/bin/php', '-d', 'display_errors=0', '-d', 'log_errors=0', '-S', '127.0.0.1:8080', '-t', join(root, 'apps/apollo'), join(root, 'apps/apollo/deployment-router.php')],
        },
      },
      root,
    ),
    { code: 'unit_invalid' },
  );

  assert.deepEqual(
    readRequiredRuntimeDirectories(root),
    [
      'environment',
      'cache',
      'storage',
      'storage/app/private',
      'storage/app/public',
      'storage/framework/cache/data',
      'storage/framework/sessions',
      'storage/framework/views',
      'storage/logs',
    ],
  );
  assert.ok(requiredStorageSubdirectories(root).includes('framework/views'));
});
