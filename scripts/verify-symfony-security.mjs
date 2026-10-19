import { join } from 'node:path';
import assert from 'node:assert/strict';
import { assertCheckout, assertCoreComposition, php, root, run } from './core/runtime.mjs';

assertCheckout(); assertCoreComposition();
const mode = process.argv[2] ?? 'all';
assert.ok(['all', 'headers', 'yaml'].includes(mode));
console.log(run(php, [join(root, 'tests/core/symfony-security.php'), mode], { cwd: root, timeout: 30_000 }));
