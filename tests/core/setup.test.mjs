import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertApprovedDiff, assertCheckout, assertCoreComposition, core, patch, run } from '../../scripts/core/runtime.mjs';

test('permits only line-ending and Git index abbreviation differences in the approved composition patch', () => {
  const expected = readFileSync(patch, 'utf8').replace(/\r\n/g, '\n');
  const actual = expected.replace(/^index [^\n]+/gm, 'index 1234567..7654321 100644').replace(/\n/g, '\r\n');
  assertApprovedDiff(actual, expected);
});

test('rejects an absent patch, a changed version and an additional hunk', () => {
  const expected = readFileSync(patch, 'utf8');
  for (const actual of ['', expected.replace('2.10.3', '2.10.9'), `${expected}\n+unexpected`]) {
    assert.throws(() => assertApprovedDiff(actual, expected), /exact approved core composition patch/);
  }
});

test('accepts the approved checkout without modifying it', () => {
  const before = run('git', ['diff', 'HEAD']);
  assertCheckout(core);
  assertCoreComposition();
  assert.equal(run('git', ['diff', 'HEAD']), before);
});

test('keeps the dormant NativePHP mobile composition disabled', () => {
  const manifest = JSON.parse(readFileSync(join(core, 'composer.json'), 'utf8'));
  const lock = JSON.parse(readFileSync(join(core, 'composer.lock'), 'utf8'));
  const installedPackages = new Set([
    ...lock.packages.map(({ name }) => name),
    ...(lock['packages-dev'] ?? []).map(({ name }) => name),
  ]);
  const providers = readFileSync(join(core, 'bootstrap/providers.php'), 'utf8');

  assert.equal(manifest.require['aureuserp/nativephp-remote'], undefined);
  assert.equal(manifest.require['nativephp/mobile'], undefined);
  assert.equal(installedPackages.has('aureuserp/nativephp-remote'), false);
  assert.equal(installedPackages.has('nativephp/mobile'), false);
  assert.doesNotMatch(providers, /BarcodeServiceProvider/);
});

test('rejects a missing dedicated checkout', () => {
  assert.throws(() => assertCheckout(join(core, 'app')), /dedicated upstream checkout/);
});

test('rejects a different revision and preserves its files', () => {
  const directory = mkdtempSync(join(tmpdir(), 'apollo-checkout-test-'));
  try {
    run('git', ['init', '--quiet', directory], { cwd: directory });
    run('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
      'commit', '--allow-empty', '-m', 'synthetic'], { cwd: directory });
    const before = run('git', ['rev-parse', 'HEAD'], { cwd: directory });
    assert.throws(() => assertCheckout(directory), /Unexpected AureusERP revision/);
    assert.equal(run('git', ['rev-parse', 'HEAD'], { cwd: directory }), before);
  } finally {
    // Exact directory returned by mkdtemp; never a user-supplied cleanup target.
    rmSync(directory, { recursive: true, force: true });
  }
});
