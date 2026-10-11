import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import test from 'node:test';
import { php, root } from '../../../scripts/core/runtime.mjs';

test('runtime 5xx public contract retains message and only validated server correlation', () => {
  // Pure response objects: no framework bootstrap, environment/cache writes or database.
  const result = spawnSync(php, [join(root, 'tests/platform/lifecycle/error-response.php')], {
    cwd: root, encoding: 'utf8', timeout: 10000, windowsHide: true,
  });
  assert.equal(result.error, undefined); assert.equal(result.status, 0); assert.equal(result.stderr, '');
  assert.equal(result.stdout, 'Finite runtime response and safe correlation verified\n');
});
