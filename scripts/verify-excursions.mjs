import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { files, phpQuality } from './core/php-verification.mjs';
import { assertCheckout, php, root, run } from './core/runtime.mjs';

const moduleRoot = resolve(root, 'modules/Apollo/Excursions');
const testRoot = resolve(root, 'tests/excursions');
const bootstrap = resolve(root, 'apps/apollo/bootstrap.php');

assertCheckout();
switch (process.argv[2]) {
  case 'unit': {
    for (const file of files(resolve(moduleRoot, 'src'))) {
      const source = readFileSync(file, 'utf8');
      assert.doesNotMatch(source, /Apollo\\(?:Catalog|Finance|Identity|Operations|Parties|Rates|Reservations)\\(?!Contracts\\)[A-Za-z_]/);
      if (/[\\/](?:Application|Contracts|Domain)[\\/]/.test(file)) {
        assert.doesNotMatch(source, /(?:Illuminate|Symfony|Webkul)\\|Apollo\\Excursions\\(?:Infrastructure|Interfaces)\\|\b(?:app|config|env|DB)\s*\(/);
      }
    }
    const output = run(php, [resolve(testRoot, 'unit.php')]);
    assert.match(output, /Apollo excursions domain verified/);
    console.log(output);
    break;
  }
  case 'quality':
    phpQuality([moduleRoot, testRoot], moduleRoot, bootstrap, [
      bootstrap,
      resolve(root, 'apps/apollo/session-test-router.php'),
      resolve(root, 'tests/core/postgres-contention.php'),
    ]);
    console.log('Apollo excursions quality verified');
    break;
  case 'integration': {
    const output = run(process.execPath, [resolve(root, 'scripts/verify-session-auth.mjs'), 'integration', 'excursions'], { cwd: root });
    assert.match(output, /Apollo excursions PostgreSQL constraints, uniqueness, concurrency and audit verified/);
    assert.match(output, /Apollo excursions HTTP permissions, pickup priority, privacy and history verified/);
    console.log(output);
    break;
  }
  default:
    throw new Error('Usage: node scripts/verify-excursions.mjs unit|quality|integration');
}
