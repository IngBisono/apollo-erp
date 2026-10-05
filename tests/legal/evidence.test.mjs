import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { sha256, verifyIntegrity } from '../../scripts/legal/archives.mjs';
import { retainedFile, sourceTreeHash, verifyNotices } from '../../scripts/legal/evidence.mjs';

test('notices and corresponding/modified sources are real files with matching hashes', () => {
  const root = mkdtempSync(resolve(tmpdir(), 'apollo-legal-test-'));
  try {
    const text = 'Synthetic notice for a positive control, not an actual grant.';
    writeFileSync(resolve(root, 'notice.txt'), text);
    const evidence = { notices: [{ origin: 'fixture/license', file: 'notice.txt', sha256: sha256(text) }] };
    verifyNotices(root, evidence);
    assert.throws(() => verifyNotices(root, { notices: [] }));
    assert.throws(() => verifyNotices(root, { notices: [{ ...evidence.notices[0], sha256: '0'.repeat(64) }] }));
    assert.throws(() => retainedFile(root, { path: '../escape', sha256: sha256(text) }));
    assert.throws(() => verifyNotices(root, { ...evidence, modifiedFiles: [{ path: 'missing.js', sha256: sha256(text) }] }));
    writeFileSync(resolve(root, 'notice.txt'), 'altered');
    assert.throws(() => verifyNotices(root, evidence));
  } finally { rmSync(root, { recursive: true }); }
});

test('copyleft tree fingerprint detects source changes and additions', () => {
  const root = mkdtempSync(resolve(tmpdir(), 'apollo-legal-tree-'));
  try {
    mkdirSync(resolve(root, 'src'));
    writeFileSync(resolve(root, 'src/library.php'), '<?php /* synthetic */');
    const original = sourceTreeHash(root);
    assert.equal(sourceTreeHash(root), original);
    writeFileSync(resolve(root, 'src/library.php'), '<?php /* changed */');
    assert.notEqual(sourceTreeHash(root), original);
    writeFileSync(resolve(root, 'extra.php'), '<?php');
    assert.notEqual(sourceTreeHash(root), original);
  } finally { rmSync(root, { recursive: true }); }
});

test('archive SRI rejects tampering and unsupported hash syntax', () => {
  const data = Buffer.from('known archive bytes');
  const sri = 'sha256-' + Buffer.from(sha256(data), 'hex').toString('base64');
  verifyIntegrity(data, sri);
  assert.throws(() => verifyIntegrity(Buffer.from('tampered'), sri));
  assert.throws(() => verifyIntegrity(data, 'md5-bad'));
});
