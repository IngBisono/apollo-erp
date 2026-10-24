import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createWindowsOwnerFixture, windowsOwnerEnvironment, windowsPowerShell } from './owner-policy-windows-fixture.mjs';

test('owner delivery never schedules deletion before validation of its held file', { skip: process.platform !== 'win32' }, () => {
  const fixture = createWindowsOwnerFixture();
  try {
    const compiler = join(fixture.root, 'compiler');
    mkdirSync(compiler); fixture.setPrivate(compiler);
    const probe = fileURLToPath(new URL('./owner-recovery-delete-boundary.ps1', import.meta.url));
    const policy = fileURLToPath(new URL('../../modules/Apollo/Platform/native/owner-policy-windows.cs', import.meta.url));
    const native = fileURLToPath(new URL('../../modules/Apollo/Platform/native/owner-recovery-windows.cs', import.meta.url));
    const result = spawnSync(windowsPowerShell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-File', probe, policy, native], {
      input: JSON.stringify({ principal: fixture.principalId, policy: fixture.policyFile, operation: randomUUID() }),
      encoding: 'utf8', timeout: 15000, windowsHide: true, maxBuffer: 16 * 1024,
      env: { ...windowsOwnerEnvironment(), TMP: compiler, TEMP: compiler },
    });
    assert.ok(!result.error && result.status === 0 && result.stdout === 'Apollo owner delete disposition verified' && result.stderr === '',
      `Owner delete-boundary probe failed (stage=${result.stderr || 'unavailable'})`);
    console.log('Apollo owner delete disposition verified');
  } finally { fixture.close(); }
});
