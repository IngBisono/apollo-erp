import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, linkSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createWindowsOwnerFixture, windowsOwnerEnvironment, windowsPowerShell } from './owner-policy-windows-fixture.mjs';

const helper = fileURLToPath(new URL('../../modules/Apollo/Platform/native/owner-recovery-windows.ps1', import.meta.url));
test('fixed owner helper preserves private delivery and refuses malformed requests', { skip: process.platform !== 'win32' }, () => {
  const fixture = createWindowsOwnerFixture();
  try {
    const operation = randomUUID(), payload = 'synthetic-owner-delivery';
    const request = { mode: 'delivery', principal: fixture.principalId, policy: fixture.policyFile, operation, action: 'publish', payload };
    const grant = join(fixture.deliveryDirectory, `${operation}.grant`), taken = join(fixture.deliveryDirectory, `${operation}.taken`);
    const neighbor = join(fixture.root, 'neighbor.txt'); writeFileSync(neighbor, payload, { flag: 'wx' }); fixture.setPrivate(neighbor);
    const invoke = input => spawnSync(windowsPowerShell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-File', helper], {
      input: typeof input === 'object' && !Buffer.isBuffer(input) ? JSON.stringify(input) : input,
      encoding: 'utf8', timeout: 15000, windowsHide: true, env: windowsOwnerEnvironment(), maxBuffer: 32768,
    });
    const expect = (input, output) => {
      const result = invoke(input);
      assert.ok(!result.error && result.status === 0 && result.stdout === output && result.stderr === '', 'Private bridge success failed');
    };
    const deny = input => {
      const result = invoke(input);
      assert.ok(!result.error && result.status === 64 && result.stdout === '' && result.stderr === '', 'Private bridge refusal failed');
    };
    for (const invalid of ['{', 'null', '[]', Buffer.from([0xff]), 'x'.repeat(262145),
      { ...request, extra: true }, { ...request, mode: 'unknown' }, { ...request, principal: 'windows:S-1-1-0' },
      { ...request, operation: '../neighbor' }, { ...request, action: 'unknown' }, { ...request, payload: '' }]) {
      deny(invalid); assert.equal(existsSync(grant), false); assert.equal(readFileSync(neighbor, 'utf8'), payload);
    }
    expect(request, 'OK'); assert.equal(readFileSync(grant, 'utf8'), payload);
    const digest = createHash('sha256').update(payload).digest('hex');
    expect({ ...request, action: 'inspect-grant', payload: '' }, digest);
    deny(request); assert.equal(readFileSync(grant, 'utf8'), payload);
    fixture.allowEveryoneRead(grant);
    deny({ ...request, action: 'erase-grant', payload: digest }); assert.equal(readFileSync(grant, 'utf8'), payload);
    fixture.setPrivate(grant);
    const alias = join(fixture.root, 'grant-alias'); linkSync(grant, alias);
    try { deny({ ...request, action: 'erase-grant', payload: digest }); assert.equal(readFileSync(alias, 'utf8'), payload); }
    finally { unlinkSync(alias); }
    expect({ ...request, action: 'claim', payload: '' }, 'OK');
    assert.equal(existsSync(grant), false); assert.equal(readFileSync(taken, 'utf8'), payload);
    deny(request); deny({ ...request, action: 'claim', payload: '' });
    expect({ ...request, action: 'inspect-taken', payload: '' }, digest);
    deny({ ...request, action: 'erase', payload: '0'.repeat(64) }); assert.equal(readFileSync(taken, 'utf8'), payload);
    expect({ ...request, action: 'erase', payload: digest }, 'OK'); assert.equal(existsSync(taken), false);
    assert.equal(readFileSync(neighbor, 'utf8'), payload);
    console.log('Apollo owner Windows bridge verified');
  } finally { fixture.close(); }
});
