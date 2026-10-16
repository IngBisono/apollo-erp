import assert from 'node:assert/strict';
import { copyFileSync, existsSync, linkSync, mkdirSync, readFileSync, readdirSync, renameSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createWindowsOwnerFixture, windowsOwnerEnvironment, windowsPowerShell } from './owner-policy-windows-fixture.mjs';

const wrapper = fileURLToPath(new URL('../../modules/Apollo/Platform/native/owner-policy-windows.ps1', import.meta.url));
const tag = 'APOLLO_OWNER_POLICY_V1';
const encode = text => Buffer.from(text, 'utf8').toString('base64');
const protocol = (fixture, principal = fixture.principalId, path = fixture.policyFile) => `${tag}\n${encode(principal)}\n${encode(path)}\n`;

test('Windows launcher pins the installed Windows PowerShell module root', () => {
  assert.equal(windowsOwnerEnvironment().PSModulePath, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\Modules');
});

test('Compiler staging is private, independent of existing hostile TMP and removed before response', { skip: process.platform !== 'win32' }, () => {
  const fixture = createWindowsOwnerFixture();
  try {
    const tooling = join(fixture.root, 'tooling');
    const hostile = join(fixture.root, 'foreign-writable-tmp');
    mkdirSync(tooling); fixture.setPrivate(tooling);
    mkdirSync(hostile); fixture.allowEveryoneWrite(hostile);
    const copiedWrapper = join(tooling, 'owner-policy-windows.ps1');
    copyFileSync(wrapper, copiedWrapper);
    copyFileSync(fileURLToPath(new URL('./owner-policy-compiler-probe.cs', import.meta.url)), join(tooling, 'owner-policy-windows.cs'));
    const result = spawnSync(windowsPowerShell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-File', copiedWrapper], {
      input: protocol(fixture), encoding: 'utf8', timeout: 15_000, windowsHide: true,
      env: { ...windowsOwnerEnvironment(), TMP: hostile, TEMP: hostile }, maxBuffer: 32 * 1024,
    });
    assert.ok(!result.error && result.status === 0 && result.stderr === '' &&
      result.stdout === 'APOLLO_PRIVATE_COMPILER_VERIFIED', 'Compiler must use verified private staging, not inherited TMP');
    assert.deepEqual(readdirSync(hostile), [], 'Foreign temp must remain untouched');
    assert.deepEqual(readdirSync(tooling).sort(), ['owner-policy-windows.cs', 'owner-policy-windows.ps1']);
    const rejected = spawnSync(windowsPowerShell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-File', copiedWrapper], {
      input: protocol(fixture), encoding: 'utf8', timeout: 15_000, windowsHide: true,
      env: { ...windowsOwnerEnvironment(), TMP: hostile, TEMP: hostile, APOLLO_TEST_COMPILER_PROBE: 'preserve' }, maxBuffer: 32 * 1024,
    });
    assert.ok(!rejected.error && rejected.status === 64 && rejected.stdout === '' && rejected.stderr === '',
      'Unexpected cleanup entries must deny without emitting a partial authority response');
    const preserved = readdirSync(tooling).filter(name => name.startsWith('.apollo-owner-compiler-'));
    assert.equal(preserved.length, 1, 'Unsafe cleanup preserves the exact private workspace');
    assert.ok(existsSync(join(tooling, preserved[0], 'unexpected')));
    assert.deepEqual(readdirSync(hostile), []);
  } finally { fixture.close(); }
});

test('Windows owner policy reads private handles and rejects unsafe authority, paths and protocol', { skip: process.platform !== 'win32' }, () => {
  const fixture = createWindowsOwnerFixture();
  const invoke = (input, environment = {}) => spawnSync(windowsPowerShell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-File', wrapper], {
    input, encoding: 'utf8', timeout: 15_000, windowsHide: true,
    env: { ...windowsOwnerEnvironment(), ...environment }, maxBuffer: 32 * 1024,
  });
  const outcome = (input, accepted, environment) => {
    const result = invoke(input, environment);
    assert.equal(result.error, undefined, 'Native process launch must complete');
    assert.equal(result.signal, null);
    // Do not echo a response or an OS identifier in a failing test diagnostic.
    assert.ok(result.status === (accepted ? 0 : 64) && result.stderr === '' && (accepted || result.stdout === ''),
      'Native owner policy outcome must be finite and private');
    if (!accepted) return;
    const lines = result.stdout.split('\n');
    assert.ok(lines.length === 6 && lines[0] === tag && lines[5] === '', 'Exact native response protocol');
    const decoded = lines.slice(1, 5).map(line => Buffer.from(line, 'base64').toString('utf8'));
    assert.ok(decoded[0] === fixture.principalId && decoded[1] === fixture.policyFile &&
      decoded[2] === fixture.deliveryDirectory && decoded[3] === readFileSync(fixture.policyFile, 'utf8'),
      'Response must describe the actual private fixture and exact bytes');
  };
  try {
    outcome(protocol(fixture), true);
    outcome(protocol(fixture), true, { TMP: join(fixture.root, 'missing-compiler-tmp'),
      TEMP: join(fixture.root, 'missing-compiler-temp'), USERNAME: 'synthetic-foreign' });
    outcome(protocol(fixture, 'windows:S-1-5-21-1-2-3-999999'), false);
    for (const path of [fixture.root, fixture.deliveryDirectory, fixture.policyFile + ':alternate',
      fixture.policyFile + '.', fixture.policyFile + ' ', join(fixture.root, '..') + '\\owner-policy.json',
      fixture.policyFile.replaceAll('\\', '/'), '\\\\localhost\\C$\\owner-policy.json']) {
      outcome(protocol(fixture, fixture.principalId, path), false);
    }
    for (const input of ['', `${tag}\n`, protocol(fixture) + '\n', protocol(fixture) + 'extra\n',
      protocol(fixture).replaceAll('\n', '\r\n'), `${tag}\n%%%\n${encode(fixture.policyFile)}\n`, 'x'.repeat(32769)]) {
      outcome(input, false);
    }
    for (const path of [fixture.root, fixture.policyFile, fixture.deliveryDirectory]) {
      fixture.allowEveryoneRead(path);
      try { outcome(protocol(fixture), false); }
      finally { fixture.setPrivate(path); }
      outcome(protocol(fixture), true);
    }
    const original = readFileSync(fixture.policyFile);
    writeFileSync(fixture.policyFile, Buffer.alloc(16385, 120));
    outcome(protocol(fixture), false);
    writeFileSync(fixture.policyFile, Buffer.from([0xc3, 0x28]));
    outcome(protocol(fixture), false);
    writeFileSync(fixture.policyFile, original);
    const hardlink = join(fixture.root, 'policy-hardlink');
    linkSync(fixture.policyFile, hardlink);
    try { outcome(protocol(fixture), false); } finally { unlinkSync(hardlink); }
    outcome(protocol(fixture), true);
    const realDelivery = join(fixture.root, 'delivery-original');
    renameSync(fixture.deliveryDirectory, realDelivery);
    symlinkSync(realDelivery, fixture.deliveryDirectory, 'junction');
    try { outcome(protocol(fixture), false); }
    finally { unlinkSync(fixture.deliveryDirectory); renameSync(realDelivery, fixture.deliveryDirectory); }
    const alias = join(fixture.root, 'alias');
    symlinkSync(fixture.root, alias, 'junction');
    try { outcome(protocol(fixture, fixture.principalId, join(alias, 'owner-policy.json')), false); }
    finally { unlinkSync(alias); }
    assert.throws(() => fixture.setPrivate(join(fixture.root, '..')));
    assert.throws(() => fixture.allowEveryoneRead(wrapper));
    // close() must unlink junctions before recursion and preserve their external target.
    const other = createWindowsOwnerFixture();
    try {
      symlinkSync(other.root, join(fixture.root, 'cleanup-junction'), 'junction');
      linkSync(other.policyFile, join(fixture.root, 'cleanup-hardlink'));
      fixture.close();
      assert.ok(existsSync(other.policyFile) && readFileSync(other.policyFile).length > 0, 'Cleanup preserves other owned fixtures');
    } finally { other.close(); }
    console.log('Apollo Windows owner policy verified');
  } finally { fixture.close(); }
});
