import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { changedPaths, classifyPaths } from '../../scripts/ci/changed-areas.mjs';

const none = { frontend: false, core: false, legal: false, windows: false, owner_policy: false };
const all = { frontend: true, core: true, legal: true, windows: true, owner_policy: true };

test('prose changes use only the Linux baseline', () => {
  assert.deepEqual(classifyPaths(['docs/development/core-foundation.md', 'AGENTS.md', 'modules/Apollo/README.md']), none);
});

test('frontend runtime and contract inputs also select their Core consumers', () => {
  assert.deepEqual(classifyPaths(['apps/backoffice/src/App.tsx']), { ...none, frontend: true, core: true });
  assert.deepEqual(classifyPaths(['docs/contracts/platform-v1.openapi.json']), { ...none, frontend: true, core: true });
  assert.deepEqual(classifyPaths(['apps/backoffice/e2e/zones.spec.ts']), { ...none, frontend: true, core: true });
  assert.deepEqual(classifyPaths(['apps/backoffice/playwright.config.ts']), { ...none, frontend: true, core: true });
  assert.deepEqual(classifyPaths(['apps/backoffice/tests/App.test.tsx']), { ...none, frontend: true });
  // Storybook drivers run in the frontend job only; their sources live under apps/backoffice.
  for (const path of ['scripts/storybook.mjs', 'scripts/verify-design-catalog.mjs']) assert.deepEqual(classifyPaths([path]), { ...none, frontend: true }, path);
  assert.deepEqual(classifyPaths(['apps/backoffice/.storybook/tests/catalog.e2e.ts']), { ...none, frontend: true, core: true });
  assert.deepEqual(classifyPaths(['apps/backoffice/src/components/Button.stories.tsx']), { ...none, frontend: true, core: true });
});

test('PHP, legal data and Windows-specific paths select the affected suites', () => {
  assert.deepEqual(classifyPaths(['modules/Apollo/Identity/src/Provider.php']), { ...none, core: true });
  assert.deepEqual(classifyPaths(['tests/platform/deployment-descriptor.test.mjs']), { ...none, windows: true });
  assert.deepEqual(classifyPaths(['scripts/platform/runtime-launcher.mjs']), { ...none, windows: true, core: true });
  assert.deepEqual(classifyPaths(['docs/licensing/inventory.json']), { ...none, legal: true });
  assert.deepEqual(classifyPaths(['apps/backoffice/e2e/zones.spec.ts', 'config/licensing-policy.json']), { ...none, frontend: true, core: true, legal: true });
});

test('operator backup and activation scripts, contracts and fixtures select only Core', () => {
  for (const path of ['tests/platform/backup/archive.test.mjs', 'tests/platform/backup/canonical-data.php',
    'tests/platform/backup/activation-contracts.test.mjs', 'tests/platform/backup/activation-http.mjs',
    'scripts/platform/backup/activate.mjs', 'modules/Apollo/Identity/src/Contracts/RestoredAccessRevocation.php',
    'modules/Apollo/Platform/src/Contracts/RestoredQueueReconciliation.php',
    'scripts/verify-operator-backup.mjs']) {
    assert.deepEqual(classifyPaths([path]), { ...none, core: true }, path);
  }
});

test('dedicated isolation tests and fixtures select only Core', () => {
  for (const path of ['tests/isolation/api.mjs', 'tests/isolation/fixture.mjs', 'tests/isolation/canonical.php',
    'tests/isolation/postgres.php', 'tests/isolation/queues.mjs', 'tests/isolation/principals.mjs', 'tests/isolation/principals-cache.php',
    'tests/isolation/principals-fixture.mjs', 'tests/isolation/units.mjs', 'tests/isolation/units-worker.mjs',
    'scripts/platform/provision-installation.sh',
    'modules/Apollo/Platform/src/Runtime/ExecutableCache.php']) {
    assert.deepEqual(classifyPaths([path]), { ...none, core: true }, path);
  }
});

test('Linux custody adapter sources, packaging and fixtures select their consumers', () => {
  for (const path of ['modules/Apollo/Platform/native/custody-linux/adapter.c',
    'scripts/platform/build-custody-linux.sh', 'scripts/platform/custody-linux-sbom.mjs']) {
    assert.deepEqual(classifyPaths([path]), { ...none, core: true, legal: true }, path);
  }
  assert.deepEqual(classifyPaths(['tests/isolation/custody-linux.test.mjs']), { ...none, core: true });
  assert.deepEqual(classifyPaths(['tests/isolation/custody-journal.mjs']), { ...none, core: true });
  assert.deepEqual(classifyPaths(['scripts/platform/backup/custody-journal.mjs']), { ...none, core: true });
  assert.deepEqual(classifyPaths(['scripts/platform/backup/custody-session.mjs']), { ...none, core: true });
  assert.deepEqual(classifyPaths(['scripts/platform/adoption/retire-checkpoints.mjs']), { ...none, core: true });
  assert.deepEqual(classifyPaths(['tests/isolation/custody-retirement.test.mjs']), { ...none, core: true });
  assert.deepEqual(classifyPaths(['scripts/platform/adoption/import-storage.mjs']), { ...none, core: true });
  assert.deepEqual(classifyPaths(['scripts/platform/adoption/checkpoint.mjs']), { ...none, core: true });
  assert.deepEqual(classifyPaths(['tests/isolation/custody-import.test.mjs']), { ...none, core: true });
  assert.deepEqual(classifyPaths(['tests/isolation/custody-casefold.test.mjs']), { ...none, core: true });
  assert.deepEqual(classifyPaths(['tests/isolation/custody-adoption-checkpoint.mjs']), { ...none, core: true });
  assert.deepEqual(classifyPaths(['scripts/platform/adoption/managed-window.mjs']), { ...none, core: true });
  assert.deepEqual(classifyPaths(['scripts/platform/adoption/in-place.mjs']), { ...none, core: true });
  assert.deepEqual(classifyPaths(['scripts/platform/adoption/rollback.mjs']), { ...none, core: true });
  assert.deepEqual(classifyPaths(['scripts/platform/adoption/adopt.mjs']), { ...none, core: true });
  assert.deepEqual(classifyPaths(['scripts/platform/adoption/cli.mjs']), { ...none, core: true });
  assert.deepEqual(classifyPaths(['tests/isolation/custody-adoption-window.mjs']), { ...none, core: true });
  assert.deepEqual(classifyPaths(['tests/isolation/custody-adoption-cli.mjs']), { ...none, core: true });
  assert.deepEqual(classifyPaths(['tests/platform/adoption-cli.test.mjs']), { ...none, core: true, windows: true });
  assert.deepEqual(classifyPaths(['tests/platform/ci-required.test.mjs']), { ...none, windows: true });
  assert.deepEqual(classifyPaths(['scripts/platform/adoption/publish-caches.mjs']), { ...none, core: true });
  assert.deepEqual(classifyPaths(['tests/isolation/custody-adoption-caches.test.mjs']), { ...none, core: true });
  assert.deepEqual(classifyPaths(['tests/isolation/custody-adoption-first-start.mjs']), { ...none, core: true });
});

test('a packaged notice change is not prose and selects Core and Legal', () => {
  assert.deepEqual(classifyPaths(['THIRD_PARTY_NOTICES.md']), { ...none, core: true, legal: true });
  // Other root and nested notices stay prose.
  assert.deepEqual(classifyPaths(['docs/THIRD_PARTY_NOTICES.md', 'README.md']), none);
});

test('principal and checkpoint path changes run Core and Windows platform verification', () => {
  for (const path of ['scripts/platform/installation-principals.mjs', 'scripts/platform/checkpoint-path.mjs',
    'tests/platform/principals.test.mjs', 'scripts/platform/admission.mjs', 'scripts/platform/custody-lock.mjs', 'scripts/platform/systemd-profile.mjs',
    'scripts/platform/systemd-profile-input.mjs', 'scripts/platform/systemd-client.mjs', 'scripts/platform/render-systemd-profile.mjs',
    'tests/platform/systemd-profile.test.mjs']) {
    assert.deepEqual(classifyPaths([path]), { ...none, core: true, windows: true }, path);
  }
});

test('owner-policy inputs select the full Windows policy checks and Core', () => {
  for (const path of ['modules/Apollo/Platform/src/Owner/WindowsOwnerPolicyReader.php',
    'modules/Apollo/Platform/src/Contracts/LocalOwnerPolicyAuthority.php',
    'modules/Apollo/Platform/src/Contracts/VerifiedLocalOwnerPolicy.php',
    'modules/Apollo/Platform/native/owner-policy-windows.ps1',
    'modules/Apollo/Platform/native/owner-policy-windows.cs', 'scripts/verify-local-owner-policy.mjs',
    'tests/core/local-owner-policy-unit.php', 'tests/core/local-owner-policy-host.php',
    'tests/core/local-owner-policy-unix-race.php', 'tests/platform/owner-policy-windows-fixture.mjs', 'tests/platform/owner-policy-windows-fixture.ps1']) {
    assert.deepEqual(classifyPaths([path]), { ...none, windows: true, core: true, owner_policy: true }, path);
  }
  assert.deepEqual(classifyPaths(['modules/Apollo/Platform/src/Contracts/VerifiedInstallation.php']), { ...none, core: true });
});

test('workflows, setup, composition and locks select every suite, as does full dispatch', () => {
  for (const path of ['.github/workflows/ci.yml', 'scripts/ci/acquire-postgres.mjs', 'scripts/setup-core.mjs',
    'scripts/core/runtime.mjs', 'patches/aureuserp/070cacc4-apollo-composition.patch', 'apps/core/composer.lock',
    'apps/backoffice/package-lock.json', 'tools/api-contracts/package-lock.json']) {
    assert.deepEqual(classifyPaths([path]), all, path);
  }
  assert.deepEqual(classifyPaths([], { full: true }), all);
});

test('adoption partition inputs select Core and all custody legs', () => {
  for (const path of ['tests/isolation/units.mjs', 'tests/isolation/custody-journal.mjs',
    'tests/isolation/custody-adoption-cli.mjs', 'scripts/platform/adoption/checkout.mjs']) {
    assert.deepEqual(classifyPaths([path]), { ...none, core: true }, path);
  }
});

test('owner recovery delivery, executor and fixtures select Windows with PHP and Core', () => {
  for (const path of [
    'modules/Apollo/Platform/src/OwnerDelivery/OwnerRecoveryDelivery.php',
    'modules/Apollo/Platform/native/owner-recovery-windows.cs',
    'modules/Apollo/Platform/native/owner-recovery-windows.ps1',
    'modules/Apollo/Identity/src/Infrastructure/LocalOwnerMfaRecoveryAuthority.php',
    'apps/apollo/owner-recovery.php',
    'scripts/platform/owner-recovery.mjs',
    'scripts/platform/owner-supervision.mjs',
    'scripts/verify-owner-delivery.mjs',
    'scripts/verify-owner-recovery-executor.mjs',
    'scripts/verify-owner-policy-registry.mjs',
    'tests/identity/owner-recovery-windows-delivery.test.mjs',
    'tests/identity/owner-recovery-runtime-fixture.php',
    'tests/identity/owner-mfa-recovery-authority.php',
    'tests/platform/owner-composition-host.mjs',
    'tests/platform/owner-recovery-linux-supervision.test.mjs',
    'tests/platform/owner-recovery-native-layout.ps1',
  ]) {
    assert.deepEqual(classifyPaths([path]), { ...none, windows: true, core: true, owner_policy: true }, path);
  }
});

test('maintenance tests, verifier, launcher and cleanup index migration select Core', () => {
  for (const path of ['tests/maintenance/integration.mjs', 'scripts/verify-identity-maintenance.mjs',
    'scripts/platform/identity-maintenance.mjs',
    'modules/Apollo/Identity/database/migrations/2026_10_23_000001_index_mfa_recovery_cleanup.php']) {
    assert.deepEqual(classifyPaths([path]), { ...none, core: true }, path);
  }
});

test('the three-dot diff excludes base-only changes and preserves both sides of renames', t => {
  const parent = realpathSync(tmpdir());
  const directory = mkdtempSync(join(parent, 'apollo-ci-paths-'));
  t.after(() => {
    assert.equal(dirname(realpathSync(directory)), parent);
    assert.equal(realpathSync(directory), directory);
    rmSync(directory, { recursive: true });
  });
  const git = (...args) => execFileSync('git', args, { cwd: directory, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const commit = message => git('commit', '--quiet', '-m', message);
  git('init', '--quiet', '--initial-branch=base');
  git('config', 'user.name', 'CI fixture');
  git('config', 'user.email', 'fixture@example.invalid');
  git('config', 'commit.gpgsign', 'false');
  writeFileSync(join(directory, 'old space.php'), 'synthetic');
  git('add', '.');
  commit('Common ancestor');
  git('branch', 'candidate');
  writeFileSync(join(directory, 'package-lock.json'), '{}');
  git('add', '.');
  commit('Base-only change');
  const base = git('rev-parse', 'HEAD');
  git('checkout', '--quiet', 'candidate');
  git('mv', 'old space.php', 'guía.md');
  commit('Rename');
  const head = git('rev-parse', 'HEAD');
  assert.deepEqual(changedPaths(base, head, directory), ['guía.md', 'old space.php']);
  assert.throws(() => changedPaths(base, '--help', directory), /exact commit SHA/);
});

test('appearance coverage catalog and its unit test select Core', () => {
  for (const path of ['tests/identity/appearance-coverage.mjs', 'tests/identity/appearance-coverage.test.mjs']) {
    assert.deepEqual(classifyPaths([path]), { ...none, core: true }, path);
  }
});
