import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync,
  renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { assertCheckout, assertCoreComposition, php, root, run } from './core/runtime.mjs';

assertCheckout(); assertCoreComposition();
const mode = process.argv[2];
assert.ok(['unit', 'host'].includes(mode), 'Usage: verify-local-owner-policy.mjs unit|host');
if (mode === 'unit') {
  console.log(run(php, [join(root, 'tests/core/local-owner-policy-unit.php')], { cwd: root, timeout: 30_000 }));
} else {
  if (process.platform === 'linux') {
    console.log(run(php, [join(root, 'tests/core/local-owner-policy-unix-race.php')], { cwd: root, timeout: 30000 }));
  }
  let fixture;
  try {
    if (process.platform === 'win32') {
      const { createWindowsOwnerFixture } = await import('../tests/platform/owner-policy-windows-fixture.mjs');
      fixture = createWindowsOwnerFixture();
    } else {
      assert.equal(process.platform, 'linux', 'Only verified host families are supported');
      const parent = realpathSync(tmpdir());
      const owned = mkdtempSync(join(parent, 'apollo-owner-os-'));
      const marker = randomUUID();
      const policyFile = join(owned, 'owner-policy.json');
      const deliveryDirectory = join(owned, 'delivery');
      try {
        chmodSync(owned, 0o700);
        writeFileSync(join(owned, '.fixture-owner'), marker, { flag: 'wx', mode: 0o600 });
        mkdirSync(deliveryDirectory, { mode: 0o700 });
        writeFileSync(policyFile, '{}', { flag: 'wx', mode: 0o600 });
        const targets = new Set([owned, policyFile, deliveryDirectory]);
        const setMode = (path, broad) => {
          assert.ok(targets.has(path) && realpathSync(path) === path && !lstatSync(path).isSymbolicLink());
          chmodSync(path, lstatSync(path).isDirectory() ? (broad ? 0o755 : 0o700) : (broad ? 0o644 : 0o600));
        };
        fixture = { root: owned, policyFile, deliveryDirectory, principalId: `unix:${process.getuid()}`,
          setPrivate: path => setMode(path, false), allowEveryoneRead: path => setMode(path, true),
          close() {
            assert.equal(dirname(owned), parent);
            assert.equal(realpathSync(owned), owned);
            assert.ok(!lstatSync(owned).isSymbolicLink() && basename(owned).startsWith('apollo-owner-os-'));
            assert.equal(readFileSync(join(owned, '.fixture-owner'), 'utf8'), marker);
            // All links introduced below are explicitly removed before close.
            rmSync(owned, { recursive: true });
          } };
      } catch (error) {
        // Acquisition cleanup is confined to the just-created physical path.
        assert.equal(dirname(owned), parent);
        assert.equal(realpathSync(owned), owned);
        assert.ok(!lstatSync(owned).isSymbolicLink());
        rmSync(owned, { recursive: true });
        throw error;
      }
    }
    const sentinel = `SYNTHETIC-PRIVATE-${randomUUID()}`;
    const installation = randomUUID();
    let policy = { schema_version: 1, operator_id: 'operator-owner', installation_id: installation,
      principal_id: fixture.principalId, owner_reference: sentinel };
    function save(value = policy) {
      writeFileSync(fixture.policyFile, JSON.stringify(value) + '\n', { mode: 0o600 });
      fixture.setPrivate(fixture.policyFile);
    }
    function probe(accepted = true, changes = {}, extraEnvironment = {}) {
      const data = { installation_id: installation, principal_id: fixture.principalId, owner_reference: sentinel,
        sha256: createHash('sha256').update(readFileSync(fixture.policyFile)).digest('hex'),
        policy_file: fixture.policyFile, delivery_directory: fixture.deliveryDirectory, ...changes };
      const child = spawnSync(php, ['-d', 'display_errors=0', '-d', 'log_errors=0', join(root, 'tests/core/local-owner-policy-host.php')], {
        cwd: root, env: { ...process.env, ...extraEnvironment, APOLLO_OWNER_POLICY_HOST_TEST: 'synthetic' },
        input: JSON.stringify(data) + '\n', encoding: 'utf8', timeout: 60_000, windowsHide: true, maxBuffer: 16 * 1024,
      });
      assert.equal(child.error, undefined);
      assert.equal(child.signal, null);
      assert.ok(!`${child.stdout}${child.stderr}`.includes(sentinel));
      assert.equal(child.status, accepted ? 0 : 1, 'Unexpected local owner policy outcome');
      assert.equal(child.stdout, accepted ? 'Synthetic local owner policy accepted.\n' : '');
      assert.equal(child.stderr, accepted ? '' : 'Synthetic local owner policy unavailable.\n');
    }
    save(); probe();
    probe(true, {}, { USERNAME: 'synthetic-foreign', USER: 'synthetic-foreign', PSModulePath: 'invalid-synthetic-module-path' });
    probe(false, { sha256: 'f'.repeat(64) });
    const foreign = process.platform === 'win32' ? 'windows:S-1-5-21-0-0-0-1' : `unix:${process.getuid() === 0 ? 1 : 0}`;
    probe(false, { principal_id: foreign });
    save({ ...policy, operator_id: 'operator-foreign' }); probe(false); save();
    for (const target of [fixture.root, fixture.policyFile, fixture.deliveryDirectory]) {
      fixture.allowEveryoneRead(target);
      try { probe(false); }
      finally { fixture.setPrivate(target); }
      probe();
    }
    const hardlink = join(fixture.root, 'policy-hardlink');
    linkSync(fixture.policyFile, hardlink);
    try { probe(false); } finally { unlinkSync(hardlink); }
    probe();
    const renamed = join(fixture.root, 'delivery.saved');
    renameSync(fixture.deliveryDirectory, renamed);
    try { probe(false); } finally { renameSync(renamed, fixture.deliveryDirectory); }
    probe();
    if (process.platform === 'linux') {
      const original = join(fixture.root, 'policy.saved');
      renameSync(fixture.policyFile, original);
      try {
        symlinkSync(original, fixture.policyFile);
        probe(false);
      } finally {
        if (existsSync(fixture.policyFile)) { assert.ok(lstatSync(fixture.policyFile).isSymbolicLink()); unlinkSync(fixture.policyFile); }
        renameSync(original, fixture.policyFile);
      }
      probe();
    }
    assertCoreComposition();
    console.log('Apollo local owner policy host verified');
  } finally { fixture?.close(); }
}
