import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { assertCheckout, assertCoreComposition, core, php, root, run } from './core/runtime.mjs';

const mode = process.argv[2];
const linuxPhp = 'php@sha256:60a100afa8efd88c0f556ce60e891c9bb8b1e8bca15721e4db07eca4fa79c07a';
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
    const nonce = randomUUID(), name = `apollo-owner-delivery-${nonce}`;
    assert.ok(!root.includes(','), 'Docker mount source must be unambiguous');
    const docker = args => spawnSync('docker', args, { cwd: root, encoding: 'utf8', timeout: 15000, windowsHide: true, maxBuffer: 4096 });
    try {
      checked('docker', ['run', '--rm', '--pull=never', '--name', name, '--label', `apollo.owner-delivery=${nonce}`,
        '--network', 'none', '--read-only', '--cap-drop', 'ALL', '--user', '10001:10001',
        '--tmpfs', '/tmp:rw,noexec,nosuid,size=32m', '--mount', `type=bind,source=${root},target=/app,readonly`, '--workdir', '/app',
        linuxPhp, 'php', '-d', 'display_errors=0', '-d', 'log_errors=0', '-d', 'zend.exception_ignore_args=1', test],
      'Apollo owner private delivery Linux verified', 60000);
    } finally {
      // A failed/uncertain docker client can leave a running fixture. Remove
      // only the exact random name whose acquisition label still matches.
      const inspected = docker(['inspect', '--format', '{{index .Config.Labels "apollo.owner-delivery"}}', name]);
      if (inspected.status === 0) {
        assert.equal(inspected.stdout.trim(), nonce, 'Refuse an unowned container cleanup');
        const removed = docker(['rm', '--force', name]);
        assert.ok(!removed.error && removed.status === 0, 'Owned delivery container retirement failed');
      } else {
        // Docker clients differ in the capitalization of "no such object".
        // Ask the daemon for actual absence instead of parsing diagnostics.
        const remaining = docker(['ps', '--all', '--filter', `name=^/${name}$`, '--format', '{{.Names}}']);
        assert.ok(!remaining.error && remaining.status === 0 && remaining.stdout.trim() === '', 'Delivery container retirement is unproven');
      }
    }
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
