import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { files, phpQuality } from './core/php-verification.mjs';
import { assertCheckout, php, root, run } from './core/runtime.mjs';

const mode = process.argv[2];
const moduleRoot = resolve(root, 'modules/Apollo/Catalog');
const testRoot = resolve(root, 'tests/catalog');
const bootstrap = resolve(root, 'apps/apollo/bootstrap.php');

function independent(source) {
  assert.doesNotMatch(source, /(?:Illuminate|Symfony|Webkul)\\|Apollo\\Catalog\\(?:Infrastructure|Interfaces)\\|\b(?:app|config|env|DB)\s*\(/);
}
function publicIdentityOnly(source) {
  assert.doesNotMatch(source, /Apollo\\Identity\\(?!Contracts\\)[A-Za-z_]/);
}

assertCheckout();
if (mode === 'unit') {
  assert.throws(() => independent('use Illuminate\\Database\\Connection;'));
  assert.throws(() => independent('use Apollo\\Catalog\\Infrastructure\\PostgresCatalogStore;'));
  assert.throws(() => publicIdentityOnly('use Apollo\\Identity\\Interfaces\\SessionBoundary;'));
  for (const folder of ['Domain', 'Application']) {
    for (const path of files(resolve(moduleRoot, 'src', folder))) independent(readFileSync(path, 'utf8'));
  }
  for (const path of files(moduleRoot)) publicIdentityOnly(readFileSync(path, 'utf8'));
  const output = run(php, [resolve(testRoot, 'unit.php')]);
  assert.match(output, /Apollo catalog domain and application verified/);
  console.log(output);
  console.log('Apollo catalog architecture verified');
} else if (mode === 'quality') {
  phpQuality([moduleRoot, testRoot], moduleRoot, bootstrap, [bootstrap, resolve(root, 'apps/apollo/session-test-router.php')]);
  console.log('Apollo catalog quality verified');
} else if (mode === 'integration') {
  // Reuse the disposable Identity stack, real cookie client and request/response validator.
  const output = run(process.execPath, [resolve(root, 'scripts/verify-session-auth.mjs'), 'integration', 'catalog'], { cwd: root });
  assert.match(output, /Apollo catalog PostgreSQL restrictions and concurrency verified/);
  assert.match(output, /Apollo catalog HTTP permissions, scope, filters, idempotency and history verified/);
  console.log(output);
} else {
  throw new Error('Usage: node scripts/verify-catalog.mjs unit|quality|integration');
}
