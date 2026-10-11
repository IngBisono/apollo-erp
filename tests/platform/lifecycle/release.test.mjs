import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { verifyRelease } from '../../../scripts/platform/lifecycle/release.mjs';

function fixture(t) {
  const parent = realpathSync(tmpdir());
  const checkout = mkdtempSync(join(parent, 'apollo-release-unit-'));
  t.after(() => {
    assert.equal(dirname(realpathSync(checkout)), parent);
    assert.equal(realpathSync(checkout), checkout);
    rmSync(checkout, { recursive: true });
  });
  const git = args => execFileSync('git', args, { cwd: checkout, encoding: 'utf8', windowsHide: true }).trim();
  git(['init', '--quiet']);
  git(['config', 'user.email', 'synthetic@example.invalid']);
  git(['config', 'user.name', 'Synthetic release']);
  writeFileSync(join(checkout, 'source.txt'), 'original\n');
  git(['add', 'source.txt']); git(['commit', '--quiet', '-m', 'Synthetic release']);
  return { checkout, sha: git(['rev-parse', 'HEAD']), git };
}

test('release accepts actual clean commit, rejects fabricated SHA and dirty committed source', t => {
  const f = fixture(t);
  const result = verifyRelease(f.sha, f.checkout);
  assert.equal(result.releaseSha, f.sha); assert.equal(result.files, 1);
  assert.match(result.fingerprint, /^[a-f0-9]{64}$/);
  assert.throws(() => verifyRelease('a'.repeat(40), f.checkout), { code: 'release_invalid' });
  writeFileSync(join(f.checkout, 'source.txt'), 'changed\n');
  assert.throws(() => verifyRelease(f.sha, f.checkout), { code: 'release_invalid' });
});

test('release refuses untracked runtime code without rejecting unrelated audit documents', t => {
  const f = fixture(t);
  writeFileSync(join(f.checkout, 'GATES.local.md'), 'local acceptance ledger');
  assert.equal(verifyRelease(f.sha, f.checkout).files, 1);
  mkdirSync(join(f.checkout, 'apps/apollo'), { recursive: true });
  writeFileSync(join(f.checkout, 'apps/apollo/untrusted.php'), '<?php echo "untracked";');
  assert.throws(() => verifyRelease(f.sha, f.checkout), { code: 'release_invalid' });
});

test('release authenticates tracked observation dependencies and rejects untracked files at any depth', t => {
  const f = fixture(t);
  const directory = join(f.checkout, 'scripts/observability');
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, 'report.mjs'), 'export const schema = 1;\n');
  f.git(['add', 'scripts/observability/report.mjs']);
  f.git(['commit', '--quiet', '-m', 'Synthetic tracked observation dependency']);
  const sha = f.git(['rev-parse', 'HEAD']);
  const positive = verifyRelease(sha, f.checkout);
  assert.equal(positive.files, 2);
  writeFileSync(join(directory, 'untracked.mjs'), 'export const schema = 2;\n');
  assert.throws(() => verifyRelease(sha, f.checkout), { code: 'release_invalid' });
  // Committing this exact dependency restores the positive control, while a
  // newly added nested import must still fail the same execution-source guard.
  f.git(['add', 'scripts/observability/untracked.mjs']);
  f.git(['commit', '--quiet', '-m', 'Synthetic tracked observation extension']);
  const cleanSha = f.git(['rev-parse', 'HEAD']);
  assert.equal(verifyRelease(cleanSha, f.checkout).files, 3);
  mkdirSync(join(directory, 'nested'));
  writeFileSync(join(directory, 'nested/foreign.mjs'), 'export const unsafe = true;\n');
  assert.throws(() => verifyRelease(cleanSha, f.checkout), { code: 'release_invalid' });
});
