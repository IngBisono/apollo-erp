import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { php } from '../../scripts/core/runtime.mjs';
import { supervise } from '../../scripts/platform/owner-supervision.mjs';
import { createWindowsOwnerFixture, windowsOwnerEnvironment } from '../platform/owner-policy-windows-fixture.mjs';

test('PHP owner delivery uses actual Windows authority and private one-use files', { skip: process.platform !== 'win32', timeout: 90000 }, async () => {
  const fixture = createWindowsOwnerFixture();
  try {
    const bytes = readFileSync(fixture.policyFile), policy = JSON.parse(bytes);
    // Resolve the installed PHP binary once; the supervisor never invokes a shell.
    const located = spawnSync(php, ['-r', 'echo PHP_BINARY;'], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
    assert.ok(!located.error && located.status === 0 && located.stderr === '', 'PHP toolchain unavailable');
    const result = await supervise(located.stdout, ['-d', 'display_errors=0', '-d', 'log_errors=0', '-d', 'zend.exception_ignore_args=1',
      fileURLToPath(new URL('./owner-recovery-executor-delivery.php', import.meta.url))], JSON.stringify({
      policy: fixture.policyFile,
      registration: [policy.operator_id, policy.installation_id, policy.principal_id, policy.owner_reference,
        createHash('sha256').update(bytes).digest('hex'), randomUUID()],
    }), windowsOwnerEnvironment(), 60000);
    assert.equal(result.output, 'Apollo owner private delivery host verified\n');
    assert.deepEqual(readdirSync(fixture.deliveryDirectory), []);
    console.log('Apollo owner private delivery host verified');
  } finally { fixture.close(); }
});
