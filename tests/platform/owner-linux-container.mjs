import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { root } from '../../scripts/core/runtime.mjs';

const images = Object.freeze({
  php: 'php@sha256:60a100afa8efd88c0f556ce60e891c9bb8b1e8bca15721e4db07eca4fa79c07a',
  node: 'node@sha256:3ed98443660ff48413b5af19ecefce3b9d50845a901a43420d47cc63a9fddbe9',
});

/** Disposable real Linux host proof; credentials and external DB coordinates are never accepted. */
export function runLinuxOwnerFixture(kind, command, marker) {
  assert.ok(Object.hasOwn(images, kind) && !root.includes(','), 'Expected a fixed image and unambiguous read-only source');
  const nonce = randomUUID(), name = `apollo-owner-fixture-${nonce}`;
  const docker = (args, timeout = 15000) => spawnSync('docker', args, { cwd: root, encoding: 'utf8', timeout, windowsHide: true, maxBuffer: 65536 });
  try {
    const result = docker(['run', '--rm', '--pull=never', '--init', '--name', name, '--label', `apollo.owner-fixture=${nonce}`,
      '--network', 'none', '--read-only', '--cap-drop', 'ALL', '--user', '10001:10001',
      '--tmpfs', '/tmp:rw,noexec,nosuid,size=32m', '--mount', `type=bind,source=${root},target=/app,readonly`, '--workdir', '/app',
      images[kind], ...command], 60000);
    assert.ok(!result.error && result.status === 0 && result.signal === null && result.stderr === '' && result.stdout.includes(marker),
      'Private owner Linux fixture failed; use the bounded synthetic proof without forwarding private output.');
  } finally {
    const inspected = docker(['inspect', '--format', '{{index .Config.Labels "apollo.owner-fixture"}}', name]);
    if (inspected.status === 0) {
      assert.equal(inspected.stdout.trim(), nonce, 'Refuse an unowned fixture cleanup');
      const removed = docker(['rm', '--force', name]);
      assert.ok(!removed.error && removed.status === 0, 'Owned Linux fixture retirement failed');
    } else {
      const remaining = docker(['ps', '--all', '--filter', `name=^/${name}$`, '--format', '{{.Names}}']);
      assert.ok(!remaining.error && remaining.status === 0 && remaining.stdout.trim() === '', 'Linux fixture retirement is unproven');
    }
  }
}
