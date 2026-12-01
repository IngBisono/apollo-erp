import assert from 'node:assert/strict';
import { existsSync, readFileSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { createOwnerCompositionHost } from './owner-composition-host.mjs';

test('Linux owner composition fixture refuses outside chmod and preserves linked neighbors during cleanup', { skip: process.platform !== 'linux' }, () => {
  const fixture = createOwnerCompositionHost(), neighbor = createOwnerCompositionHost();
  try {
    assert.equal(fixture.principalId, `unix:${process.getuid()}`);
    assert.throws(() => fixture.setPrivate(neighbor.root));
    symlinkSync(neighbor.root, join(fixture.root, 'neighbor-link'));
    assert.throws(() => fixture.setPrivate(join(fixture.root, 'neighbor-link', 'owner-policy.json')));
    const before = readFileSync(neighbor.policyFile);
    fixture.close(); assert.ok(existsSync(neighbor.root)); assert.ok(readFileSync(neighbor.policyFile).equals(before));
  } finally { fixture.close(); neighbor.close(); }
});
