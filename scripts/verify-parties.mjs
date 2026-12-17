import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { files, phpQuality } from './core/php-verification.mjs';
import { assertCheckout, php, root, run } from './core/runtime.mjs';

const mode = process.argv[2];
const moduleRoot = resolve(root, 'modules/Apollo/Parties');
const testRoot = resolve(root, 'tests/parties');
const bootstrap = resolve(root, 'apps/apollo/bootstrap.php');

function independent(source) {
  assert.doesNotMatch(source, /(?:Illuminate|Symfony|Webkul)\\|Apollo\\Parties\\(?:Infrastructure|Interfaces)\\|\b(?:app|config|env|DB)\s*\(/);
}
function contractsOnly(source) {
  assert.doesNotMatch(source, /Apollo\\Identity\\(?!Contracts\\)[A-Za-z_]|Apollo\\Catalog\\/);
}

assertCheckout();
if (mode === 'unit') {
  assert.throws(() => independent('use Webkul\\Partner\\Models\\Partner;'));
  assert.throws(() => contractsOnly('use Apollo\\Identity\\Infrastructure\\AureusIdentityDirectory;'));
  for (const folder of ['Domain', 'Application']) {
    for (const file of files(resolve(moduleRoot, 'src', folder))) independent(readFileSync(file, 'utf8'));
  }
  for (const file of files(moduleRoot)) contractsOnly(readFileSync(file, 'utf8'));
  const output = run(php, [resolve(testRoot, 'unit.php')]);
  assert.match(output, /Apollo parties domain and command intent verified/);
  console.log(output);
  console.log('Apollo parties architecture verified');
} else if (mode === 'quality') {
  phpQuality([moduleRoot, testRoot], moduleRoot, bootstrap, [bootstrap, resolve(root, 'apps/apollo/session-test-router.php'),
    resolve(root, 'tests/core/postgres-contention.php')]);
  console.log('Apollo parties quality verified');
} else if (mode === 'integration') {
  const output = run(process.execPath, [resolve(root, 'scripts/verify-session-auth.mjs'), 'integration', 'parties'], { cwd: root });
  assert.match(output, /Apollo parties PostgreSQL partner integrity, concurrency, audit and canonical paging verified/);
  assert.match(output, /Apollo parties HTTP permissions, partner reuse, privacy and lifecycle verified/);
  console.log(output);
} else {
  throw new Error('Usage: node scripts/verify-parties.mjs unit|quality|integration');
}
