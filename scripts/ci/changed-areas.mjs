import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const suites = ['frontend', 'core', 'legal', 'windows', 'owner_policy'];
const shared = /^(?:\.github\/(?:workflows|actions)\/|scripts\/(?:ci\/|core\/|setup-core\.mjs$)|patches\/|\.node-version$|\.gitattributes$)|(?:^|\/)(?:[^/]+\.lock(?:\.json)?|package-lock\.json|npm-shrinkwrap\.json)$/i;
const prose = /\.md$/i;
const packagedNotice = 'THIRD_PARTY_NOTICES.md';
const baseline = /^(?:docs\/|\.github\/|tasks\/|scripts\/(?:verify-(?:planning-baseline|documentation-coherence|github-tracker)|test-github-tracker-remote)\.mjs$)/;
// Order specific consumers before broader directory matches.
const routes = [
  [/^(?:modules\/Apollo\/Platform\/native\/custody-linux\/|scripts\/platform\/(?:build-custody-linux\.sh|custody-linux-sbom\.mjs)$|THIRD_PARTY_NOTICES\.md$)/, ['core', 'legal']],
  [/^docs\/audits\/backoffice-sbom\.cdx\.json$/, ['frontend', 'legal']],
  [/^(?:docs\/contracts\/.*\.openapi\.json$|tools\/api-contracts\/(?!package\.json$)|tests\/contracts\/)/, ['frontend', 'core']],
  [/^(?:tools\/api-contracts\/package\.json$|apps\/backoffice\/(?:package\.json$|src\/components\/Input\.tsx$|public\/licenses\/))/, ['frontend', 'core', 'legal']],
  [/^apps\/backoffice\/(?:e2e\/|playwright\.config\.)/, ['frontend', 'core']],
  [/^(?:apps\/backoffice\/tests\/|scripts\/(?:frontend-sbom|storybook|verify-design-catalog)\.mjs$)/, ['frontend']],
  [/^apps\/backoffice\//, ['frontend', 'core']],
  [/^(?:docs\/licensing\/|config\/(?:licensing-policy|legal-source-pins)\.json$|scripts\/legal(?:\/|-inventory\.mjs$)|tests\/legal\/)/, ['legal']],
  [/^(?:modules\/Apollo\/Platform\/(?:src\/(?:Owner\/|Contracts\/[^/]*OwnerPolicy[^/]*$)|native\/owner-policy-)|scripts\/verify-local-owner-policy\.mjs$|tests\/core\/local-owner-policy-)/, ['windows', 'core', 'owner_policy']],
  [/^(?:modules\/Apollo\/(?:Platform\/(?:src\/OwnerDelivery\/|native\/owner-recovery-)|Identity\/src\/Infrastructure\/LocalOwnerMfaRecoveryAuthority\.php$)|apps\/apollo\/owner-recovery\.php$|scripts\/(?:platform\/owner-|verify-owner-)[^/]+\.mjs$|tests\/(?:identity\/owner-(?:recovery|mfa)-|platform\/owner-))/, ['windows', 'core', 'owner_policy']],
  [/^(?:scripts\/platform\/(?:checkpoint-path|installation-principals|admission|custody-lock|systemd-profile|systemd-profile-input|systemd-client|render-systemd-profile)\.mjs|tests\/platform\/(?:principals|systemd-profile|adoption-cli)\.test\.mjs)$/, ['windows', 'core']],
  [/^tests\/platform\/[^/]+$/, ['windows']],
  // The split custody jobs (`custody-build`, `custody-journal`, `custody-adoption`)
  // share the Core selection condition and own these suites.
  [/^(?:scripts\/platform\/adoption\/|tests\/isolation\/(?:units|custody-(?:retirement\.test|import\.test|casefold\.test|adoption-checkpoint|adoption-window|adoption-cli|adoption-first-start|adoption-caches\.test))\.mjs$)/, ['core']],
  [/^(?:scripts\/platform\/backup\/|tests\/platform\/backup\/|tests\/isolation\/custody-(?:journal\.mjs|linux\.test\.mjs)$)/, ['core']],
  [/^tests\/isolation\//, ['core']],
  [/^(?:modules\/Apollo\/Platform\/native\/|scripts\/platform\/(?:deployment-descriptor|runtime-launcher)\.mjs$)|\.(?:ps1|cs)$/i, ['windows', 'core']],
  [/^(?:apps\/apollo\/|modules\/|tests\/(?:core|identity|lab|maintenance|observability|platform\/lifecycle)\/|scripts\/(?:platform\/|observability\/|verify-(?:core|runtime-bootstrap|database-binding|owner-policy-registry|identity(?:-maintenance)?|session-auth|lab|observability|deployment-lifecycle|operator-backup|symfony-security)\.mjs$))/, ['core']],
];

export function classifyPaths(paths, { full = false } = {}) {
  if (full || paths.some(path => shared.test(path))) {
    return Object.fromEntries(suites.map(suite => [suite, true]));
  }
  const active = new Set();
  for (const path of paths) {
    // The notice is copied into the custody package, so it is an input, not prose.
    if (prose.test(path) && path !== packagedNotice) continue;
    const route = routes.find(([pattern]) => pattern.test(path));
    // Unknown runtime inputs get Linux coverage until their consumers are known.
    for (const suite of route?.[1] ?? (baseline.test(path) ? [] : ['frontend', 'core', 'legal'])) active.add(suite);
  }
  return Object.fromEntries(suites.map(suite => [suite, active.has(suite)]));
}

export function changedPaths(base, head, cwd = root) {
  for (const sha of [base, head]) assert.match(sha ?? '', /^[a-f0-9]{40}$/, 'Expected an exact commit SHA');
  // Treat a rename as removal plus addition so both suites can see it.
  const diff = execFileSync('git', ['diff', '--name-only', '-z', '--no-renames', `${base}...${head}`, '--'], {
    cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
  });
  return diff.split('\0').filter(Boolean);
}

if (import.meta.main) {
  const { CI_BASE_SHA, CI_HEAD_SHA, CI_FULL, GITHUB_OUTPUT } = process.env;
  assert.ok(GITHUB_OUTPUT, 'Expected GITHUB_OUTPUT');
  assert.match(CI_BASE_SHA ?? '', /^[a-f0-9]{40}$/, 'Expected an exact base commit SHA');
  const paths = CI_HEAD_SHA ? changedPaths(CI_BASE_SHA, CI_HEAD_SHA) : [];
  const areas = classifyPaths(paths, { full: CI_FULL === 'true' });
  const outputs = Object.entries({ ...areas, base: CI_BASE_SHA }).map(([key, value]) => `${key}=${value}`);
  appendFileSync(GITHUB_OUTPUT, outputs.join('\n') + '\n');
}
