import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { assertCheckout, assertCoreComposition, core, php, root, run } from './core/runtime.mjs';
import { runLinuxOwnerFixture } from '../tests/platform/owner-linux-container.mjs';

const mode = process.argv[2];
assert.ok(['unit', 'host', 'linux', 'integration', 'runtime', 'quality'].includes(mode), 'Usage: verify-owner-recovery-executor.mjs unit|host|linux|integration|runtime|quality');
assertCheckout(); assertCoreComposition();
function checkedNode(args, marker, timeout = 150000) {
  const result = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8', timeout, windowsHide: true, maxBuffer: 65536 });
  assert.ok(!result.error && result.status === 0 && result.signal === null && result.stderr === '' && result.stdout.includes(marker),
    'Owner executor proof failed; inspect the synthetic check without forwarding private output.');
}
if (mode === 'unit') {
  checkedNode(['--test', 'tests/identity/owner-recovery-protocol.test.mjs', 'tests/platform/owner-recovery-windows-supervision.test.mjs'],
    process.platform === 'win32' ? 'Apollo owner Windows supervision verified' : 'owner metadata is bound');
  if (process.platform === 'linux') {
    checkedNode(['--test', 'tests/platform/owner-recovery-linux-supervision.test.mjs', 'tests/platform/owner-composition-host.test.mjs'], 'Apollo owner Linux supervision verified');
  } else {
    runLinuxOwnerFixture('node', ['node', '--test', 'tests/platform/owner-recovery-linux-supervision.test.mjs',
      'tests/identity/owner-recovery-protocol.test.mjs', 'tests/platform/owner-composition-host.test.mjs'], 'Apollo owner Linux supervision verified');
  }
  console.log('Apollo owner executor supervision verified');
} else if (mode === 'host' || mode === 'linux') {
  checkedNode(['scripts/verify-owner-delivery.mjs', mode], `Apollo owner private delivery ${mode === 'host' ? 'Windows' : 'Linux'} verified`);
  console.log(`Apollo owner private delivery ${mode === 'host' ? 'Windows' : 'Linux'} verified`);
} else if (mode === 'integration' || mode === 'runtime') {
  checkedNode([`tests/identity/owner-recovery-${mode === 'integration' ? 'composition' : 'runtime'}.mjs`],
    mode === 'integration' ? 'Apollo owner executor PostgreSQL composition verified' : 'Apollo owner executor committed recovery verified', 240000);
  console.log(mode === 'integration' ? 'Apollo owner executor PostgreSQL composition verified' : 'Apollo owner executor committed recovery verified');
} else {
  checkedNode(['scripts/verify-owner-delivery.mjs', 'quality'], 'Apollo owner private delivery quality verified');
  const entry = join(root, 'apps/apollo/owner-recovery.php');
  run(php, ['-l', entry]);
  run(php, ['vendor/bin/pint', '--test', entry], { cwd: core });
  run(php, ['vendor/bin/phpstan', 'analyse', entry, `--autoload-file=${join(root, 'apps/apollo/bootstrap.php')}`,
    '--level=5', '--no-progress', '--memory-limit=512M'], { cwd: core });
  for (const name of ['owner-recovery-composition-fixture.php', 'owner-recovery-runtime-fixture.php']) {
    const file = join(root, 'tests/identity', name);
    run(php, ['-l', file]); run(php, ['vendor/bin/pint', '--test', file], { cwd: core });
  }
  for (const file of ['scripts/platform/owner-recovery.mjs', 'scripts/platform/owner-supervision.mjs']) {
    const result = spawnSync(process.execPath, ['--check', join(root, file)], { encoding: 'utf8', timeout: 10000, windowsHide: true });
    assert.ok(!result.error && result.status === 0 && result.stderr === '', 'Owner JS syntax proof failed');
  }
  console.log('Apollo owner executor quality verified');
}
