import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { assertCoreComposition, php, root, run } from './core/runtime.mjs';
import { lifecycleFixture } from '../tests/platform/lifecycle/fixture.mjs';

async function runWithIntegrationFixture(commandArgs, timeout = 240000) {
  const parent = realpathSync(tmpdir());
  const owned = mkdtempSync(join(parent, 'apollo-maintenance-'));
  let fixture;
  try {
    // Allocate in the parent so killing the test cannot bypass teardown or race container creation.
    fixture = await lifecycleFixture(owned, 'http://127.0.0.1:59843');
    return run(process.execPath, commandArgs(owned, fixture.container), { cwd: root, timeout, killSignal: 'SIGKILL' });
  } finally {
    try { fixture?.close(); } finally {
      const resolved = realpathSync(owned);
      assert.equal(dirname(resolved), parent); assert.equal(resolved, owned);
      rmSync(owned, { recursive: true, maxRetries: 3 });
    }
  }
}

async function verifyTimeoutCleanup() {
  let owned;
  let containerId;
  const findContainer = (timeout = 30000) => run('docker', ['ps', '--all', '--no-trunc',
    '--filter', `id=${containerId}`, '--format={{.ID}}'], { timeout });
  await assert.rejects(runWithIntegrationFixture((directory, name) => {
    owned = directory;
    containerId = run('docker', ['inspect', '--format={{.Id}}', name]);
    assert.match(containerId, /^[a-f0-9]{64}$/);
    assert.ok(existsSync(directory));
    assert.equal(findContainer(), containerId);
    return ['-e', 'setInterval(() => {}, 1000)'];
  }, 1000), { code: 'ETIMEDOUT' });
  assert.equal(existsSync(owned), false);
  const deadline = performance.now() + 30000;
  while (performance.now() < deadline) {
    const remaining = Math.max(1, Math.ceil(deadline - performance.now()));
    try {
      if (findContainer(remaining) === '') {
        console.log('Apollo identity maintenance timeout cleanup verified');
        return;
      }
    } catch (error) {
      if (error.code !== 'ETIMEDOUT') throw error;
      break;
    }
    await delay(Math.min(500, Math.max(0, deadline - performance.now())));
  }
  throw new Error(`Docker did not confirm removal of timeout fixture container ${containerId} within 30 seconds.`);
}

const mode = process.argv[2];
const service = join(root, 'modules/Apollo/Identity/src/Application/MfaRecoveryMaintenance.php');
const entry = join(root, 'apps/apollo/identity-maintenance.php');
const boundary = join(root, 'tests/maintenance/boundary.php');
const growth = join(root, 'tests/maintenance/growth.php');
const migration = join(root, 'modules/Apollo/Identity/database/migrations/2026_10_23_000001_index_mfa_recovery_cleanup.php');
assertCoreComposition();
if (mode === 'unit') {
  console.log(run(process.execPath, ['--test', 'tests/maintenance/supervision.test.mjs',
    'tests/platform/lifecycle/supervision.test.mjs'], { cwd: root }));
  console.log('Apollo identity maintenance supervision verified');
} else if (mode === 'integration' || mode === 'runtime') {
  if (mode === 'integration') await verifyTimeoutCleanup();
  console.log(await runWithIntegrationFixture((owned, container) =>
    ['tests/maintenance/integration.mjs', mode, owned, container]));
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
