import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import test from 'node:test';
import { php, root } from '../../../scripts/core/runtime.mjs';

test('Identity revocation and Platform quarantine honor the offline transaction and audit contracts', () => {
  const output = execFileSync(php, [join(root, 'tests/platform/backup/activation-contracts.php')], {
    encoding: 'utf8', timeout: 10_000, windowsHide: true,
  });
  assert.equal(output, 'Apollo restore activation contracts verified\n');
});
