import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { files, phpQuality } from './core/php-verification.mjs';
import { assertCheckout, php, root, run } from './core/runtime.mjs';

const moduleRoot = resolve(root, 'modules/Apollo/Rates');
const testRoot = resolve(root, 'tests/rates');
const bootstrap = resolve(root, 'apps/apollo/bootstrap.php');

assertCheckout();
switch (process.argv[2]) {
  case 'unit': {
    for (const file of files(resolve(moduleRoot, 'src'))) {
      const source = readFileSync(file, 'utf8');
      assert.doesNotMatch(source, /Apollo\\(?:Catalog|Excursions|Finance|Identity|Parties)\\(?!Contracts\\)[A-Za-z_]/);
      if (/[\\/](?:Application|Contracts|Domain)[\\/]/.test(file)) {
        assert.doesNotMatch(source, /(?:Illuminate|Symfony|Webkul)\\|Apollo\\Rates\\(?:Infrastructure|Interfaces)\\|\b(?:app|config|env|DB)\s*\(/);
      }
    }
    const output = run(php, [resolve(testRoot, 'unit.php')]);
    assert.match(output, /Apollo transfer rates domain verified/);
    console.log(output);
    break;
  }
  case 'quality':
    phpQuality([moduleRoot, testRoot], moduleRoot, bootstrap, [bootstrap, resolve(root, 'apps/apollo/session-test-router.php'),
      resolve(root, 'tests/core/postgres-contention.php')]);
    console.log('Apollo transfer rates quality verified');
    break;
  case 'integration': {
    const timeoutMs = 1_800_000;
    const output = run(process.execPath, [resolve(root, 'scripts/verify-session-auth.mjs'), 'integration', 'rates'], {
      cwd: root,
      env: { ...process.env, APOLLO_SESSION_TIMEOUT_MS: String(timeoutMs) },
      timeout: timeoutMs + 60_000,
    });
    assert.match(output, /Apollo transfer rates PostgreSQL constraints, audit and exclusion verified/);
    assert.match(output, /Apollo supplier rates PostgreSQL overlap, contract, retention and guarded rollback verified/);
    assert.match(output, /Apollo transfer rates HTTP and options verified/);
    assert.match(output, /Apollo supplier rates HTTP, permissions and confidentiality verified/);
    console.log(output);
    break;
  }
  default:
    throw new Error('Usage: node scripts/verify-rates.mjs unit|quality|integration');
}
