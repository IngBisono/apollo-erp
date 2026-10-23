import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertCheckout, assertCoreComposition, php, root, run } from './core/runtime.mjs';

const mode = process.argv[2];
const service = join(root, 'modules/Apollo/Identity/src/Application/MfaRecoveryMaintenance.php');
const entry = join(root, 'apps/apollo/identity-maintenance.php');
const boundary = join(root, 'tests/maintenance/boundary.php');
const growth = join(root, 'tests/maintenance/growth.php');
const migration = join(root, 'modules/Apollo/Identity/database/migrations/2026_10_23_000001_index_mfa_recovery_cleanup.php');
assertCheckout(); assertCoreComposition();
if (mode === 'unit') {
  console.log(run(process.execPath, ['--test', 'tests/maintenance/supervision.test.mjs',
    'tests/platform/lifecycle/supervision.test.mjs'], { cwd: root }));
  console.log('Apollo identity maintenance supervision verified');
} else if (mode === 'integration' || mode === 'runtime') {
  console.log(run(process.execPath, ['tests/maintenance/integration.mjs', ...(mode === 'runtime' ? ['runtime'] : [])],
    { cwd: root, timeout: 240000 }));
} else if (mode === 'quality') {
  assert.doesNotMatch(readFileSync(service, 'utf8'), /Illuminate\\|Symfony\\|Webkul\\|Apollo\\Identity\\(?:Infrastructure|Interfaces)|\b(?:app|config|env|DB)\s*\(/);
  for (const file of [service, entry, boundary, growth, migration]) run(php, ['-l', file]);
  for (const file of ['scripts/platform/identity-maintenance.mjs', 'tests/maintenance/integration.mjs',
    'tests/maintenance/supervision.test.mjs', 'tests/maintenance/await-cycles.mjs', 'scripts/platform/lifecycle/supervision.mjs']) {
    run(process.execPath, ['--check', file], { cwd: root });
  }
  console.log(run(php, ['vendor/bin/pint', '--test', service, entry, boundary, growth, migration]));
  console.log(run(php, ['vendor/bin/phpstan', 'analyse', service, entry,
    `--autoload-file=${join(root, 'apps/apollo/bootstrap.php')}`, '--level=5', '--no-progress', '--memory-limit=512M']));
  console.log('Apollo identity maintenance quality verified');
} else throw new Error('Usage: verify-identity-maintenance.mjs unit|integration|runtime|quality');
