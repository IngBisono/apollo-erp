import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { assertCheckout, assertCoreComposition, core, php, root, run } from './core/runtime.mjs';
import { runLinuxOwnerFixture } from '../tests/platform/owner-linux-container.mjs';

const mode = process.argv[2];
assert.ok(['host', 'linux', 'quality'].includes(mode), 'Usage: verify-owner-delivery.mjs host|linux|quality');
assertCheckout(); assertCoreComposition();
function checked(command, args, marker, timeout = 120000) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8', timeout, windowsHide: true, maxBuffer: 65536 });
  assert.ok(!result.error && result.status === 0 && result.signal === null && result.stdout.includes(marker) && result.stderr === '',
    'Private owner delivery check failed; inspect the synthetic fixture without forwarding private output.');
}
if (mode === 'host') {
  assert.equal(process.platform, 'win32', 'The host mode requires the actual Windows OS boundary');
  checked(process.execPath, ['--test', 'tests/platform/owner-recovery-windows-bridge.test.mjs'], 'Apollo owner Windows bridge verified');
  checked(process.execPath, ['--test', 'tests/identity/owner-recovery-windows-delivery.test.mjs'], 'Apollo owner private delivery host verified');
  console.log('Apollo owner private delivery Windows verified');
} else if (mode === 'linux') {
  const test = 'tests/identity/owner-recovery-linux-delivery.php';
  if (process.platform === 'linux') {
    checked(php, ['-d', 'display_errors=0', '-d', 'log_errors=0', '-d', 'zend.exception_ignore_args=1', test],
      'Apollo owner private delivery Linux verified');
  } else {
    runLinuxOwnerFixture('php', ['php', '-d', 'display_errors=0', '-d', 'log_errors=0', '-d', 'zend.exception_ignore_args=1', test],
      'Apollo owner private delivery Linux verified');
  }
  console.log('Apollo owner private delivery Linux verified');
} else {
  const module = join(root, 'modules/Apollo/Platform/src/OwnerDelivery');
  const files = [...readdirSync(module).filter(file => file.endsWith('.php')).map(file => join(module, file)),
    join(root, 'tests/identity/owner-recovery-executor-delivery.php'), join(root, 'tests/identity/owner-recovery-linux-delivery.php')];
  for (const file of files) run(php, ['-l', file]);
  run(php, ['vendor/bin/pint', '--test', ...files], { cwd: core });
  run(php, ['vendor/bin/phpstan', 'analyse', module, `--autoload-file=${join(root, 'apps/apollo/bootstrap.php')}`,
    '--level=5', '--no-progress', '--memory-limit=512M'], { cwd: core });
  console.log('Apollo owner private delivery quality verified');
}
