import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { files, phpQuality } from './core/php-verification.mjs';
import { assertCheckout, php, root, run } from './core/runtime.mjs';

const moduleRoot = resolve(root, 'modules/Apollo/Finance');
const testRoot = resolve(root, 'tests/finance');
const bootstrap = resolve(root, 'apps/apollo/bootstrap.php');

assertCheckout();
switch (process.argv[2]) {
  case 'unit': {
    for (const file of files(resolve(moduleRoot, 'src'))) {
      const source = readFileSync(file, 'utf8');
      assert.doesNotMatch(source, /Apollo\\(?:Catalog|Excursions|Identity|Operations|Parties|Rates|Reservations)\\(?!Contracts\\)[A-Za-z_]/);
      if (/[\\/](?:Application|Contracts|Domain)[\\/]/.test(file)) {
        assert.doesNotMatch(source, /(?:Illuminate|Symfony|Webkul)\\|Apollo\\Finance\\(?:Infrastructure|Interfaces)\\|\b(?:app|config|env|DB)\s*\(/);
      }
    }
    // One adapter talks to the ledger. Everything else in Apollo goes through its contract.
    const adapter = resolve(moduleRoot, 'src/Infrastructure/Aureus');
    const composition = [resolve(moduleRoot, 'src/FinanceServiceProvider.php'), resolve(root, 'modules/Apollo/Platform/src/Runtime/migrate.php')];
    for (const file of files(resolve(root, 'modules/Apollo')).filter(path => path.endsWith('.php'))) {
      if (file.startsWith(adapter) || file.startsWith(resolve(moduleRoot, 'database')) || composition.includes(file)) continue;
      assert.doesNotMatch(readFileSync(file, 'utf8'), /Webkul\\Account\\|accounts_(?:account|journal|partial|full)/, `${file} bypasses the ledger adapter`);
    }
    const output = run(php, [resolve(testRoot, 'unit.php')]);
    assert.match(output, /Apollo finance domain verified/);
    console.log(output);
    break;
  }
  case 'quality':
    phpQuality([moduleRoot, testRoot], moduleRoot, bootstrap, [bootstrap, resolve(root, 'apps/apollo/session-test-router.php'),
      resolve(root, 'tests/core/postgres-contention.php')]);
    console.log('Apollo finance quality verified');
    break;
  case 'integration': {
    const timeoutMs = 1_800_000;
    const output = run(process.execPath, [resolve(root, 'scripts/verify-session-auth.mjs'), 'integration', 'finance'], {
      cwd: root,
      env: { ...process.env, APOLLO_SESSION_TIMEOUT_MS: String(timeoutMs) },
      timeout: timeoutMs + 60_000,
    });
    assert.match(output, /Apollo finance ledger, rates, immutability, concurrency and isolation verified/);
    assert.match(output, /Apollo finance HTTP, idempotency, permissions, branch scope and entries verified/);
    console.log(output);
    break;
  }
  default:
    throw new Error('Usage: node scripts/verify-finance.mjs unit|quality|integration');
}
