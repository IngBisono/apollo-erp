import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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
    const invoke = (source, operation) => spawnSync(windowsPowerShell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-File', probe, policy, source], {
      input: JSON.stringify({ principal: fixture.principalId, policy: fixture.policyFile, operation }),
      encoding: 'utf8', timeout: 15000, windowsHide: true, maxBuffer: 16 * 1024,
      env: { ...windowsOwnerEnvironment(), TMP: compiler, TEMP: compiler },
    });
    const result = invoke(native, randomUUID());
    assert.ok(!result.error && result.status === 0 && result.stdout === 'Apollo owner delete disposition verified' && result.stderr === '',
      `Owner delete-boundary probe failed (stage=${result.stderr || 'unavailable'})`);
    console.log('Apollo owner delete disposition verified');

    // Interrupt the real writer just after the flush, using only a private test copy.
    const source = readFileSync(native, 'utf8');
    const flush = 'stream.Flush(true);';
    assert.equal(source.split(flush).length, 2);
    const interrupted = join(compiler, 'interrupted.cs');
    writeFileSync(interrupted, source.replace(flush, flush + ' System.Diagnostics.Process.GetCurrentProcess().Kill();'));
    const operation = randomUUID();
    const cancelled = invoke(interrupted, operation);
    assert.ok(!cancelled.error && cancelled.status !== 0 && cancelled.stderr === '' && cancelled.stdout === '');
    assert.equal(existsSync(join(fixture.deliveryDirectory, operation + '.grant')), false);
    assert.equal(readFileSync(join(fixture.deliveryDirectory, operation + '.pending'), 'utf8'), 'synthetic-private-artifact');
  } finally { fixture.close(); }
});
