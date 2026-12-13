import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { root } from '../../scripts/core/runtime.mjs';

const ciPath = join(root, '.github/workflows/ci.yml');
const ciText = readFileSync(ciPath, 'utf8');

function findBash() {
  for (const candidate of ['/bin/bash', 'C:\\Program Files\\Git\\bin\\bash.exe', 'bash']) {
    if (candidate.includes('/') || candidate.includes('\\')) {
      if (existsSync(candidate)) return candidate;
    } else {
      const probe = spawnSync(candidate, ['--version'], { encoding: 'utf8' });
      if (probe.status === 0) return candidate;
    }
  }
  return null;
}

function extractCiRequiredBlock() {
  const start = ciText.indexOf('\n  ci-required:\n');
  assert.notEqual(start, -1, 'Missing ci-required job in .github/workflows/ci.yml');
  return ciText.slice(start);
}

function extractCiRequiredScript() {
  const block = extractCiRequiredBlock();
  const match = block.match(/run:\s*\|\r?\n([\s\S]+)$/);
  assert.ok(match, 'Missing run script in ci-required');
  return match[1]
    .split(/\r?\n/)
    .map(line => line.replace(/^          /, ''))
    .join('\n');
}

function jobSection(jobName) {
  const pattern = new RegExp(`\\n  ${jobName}:\\r?\\n([\\s\\S]*?)(?=\\n  [a-z][a-z0-9-]*:|\\n*$)`);
  const match = ciText.match(pattern);
  assert.ok(match, `Missing job ${jobName} in .github/workflows/ci.yml`);
  return match[1];
}

test('split custody workflow wires custody-build, custody-journal, and custody-adoption with hash verification', () => {
  assert.equal(/\n  custody:\r?\n/.test(ciText), false, 'Monolithic custody job must be split');

  const buildJob = jobSection('custody-build');
  const journalJob = jobSection('custody-journal');
  const adoptionJob = jobSection('custody-adoption');

  for (const [name, body] of [
    ['custody-build', buildJob],
    ['custody-journal', journalJob],
    ['custody-adoption', adoptionJob],
  ]) {
    assert.match(body, /needs\.changes\.outputs\.core == 'true'/, `${name} must require core == true`);
    assert.match(body, /github\.event\.pull_request\.draft != true/, `${name} must skip drafts`);
  }

  assert.match(buildJob, /release_sha256:/);
  assert.match(buildJob, /sanitized_sha256:/);
  assert.match(buildJob, /APOLLO_REQUIRE_VERIFIED_SOURCE=1 bash scripts\/platform\/build-custody-linux\.sh/);

  for (const [name, body] of [
    ['custody-journal', journalJob],
    ['custody-adoption', adoptionJob],
  ]) {
    assert.match(body, /needs:\s*\[changes,\s*custody-build\]/, `${name} must depend on custody-build`);
    assert.equal(body.includes('build-custody-linux.sh'), false, `${name} must reuse artifacts instead of rebuilding`);
    assert.match(body, /sha256sum -c -/, `${name} must verify ELF SHA-256 against custody-build outputs`);
  }

  const legs = [...adoptionJob.matchAll(/- \{ variant: (release|sanitized), path: (new-tree|in-place), minutes: \d+ \}/g)]
    .map(([, variant, path]) => `${variant}/${path}`);
  assert.deepEqual(legs.sort(), ['release/in-place', 'release/new-tree', 'sanitized/in-place', 'sanitized/new-tree']);
  assert.match(adoptionJob, /fail-fast: false/);
  assert.doesNotMatch(adoptionJob, /continue-on-error:/);
  assert.match(adoptionJob, /"--adoption-cli=\$ADOPTION_PATH"/);
  for (const step of ['Verify offline adoption checkpoint and managed window',
    'Verify first start under real Linux principals and PostgreSQL 16']) {
    const body = adoptionJob.split('\n      - ').find(part => part.includes(`name: ${step}`));
    assert.ok(body, `Missing ${step}`);
    assert.match(body, /if: matrix\.variant == 'release' && matrix\.path == 'in-place'/);
  }

  const ciRequiredBlock = extractCiRequiredBlock();
  assert.match(ciRequiredBlock, /CI_CUSTODY_ADOPTION: \$\{\{ needs\.custody-adoption\.result \}\}/);
  assert.match(
    ciRequiredBlock,
    /needs:\s*\[changes,\s*baseline-linux,\s*baseline-windows,\s*frontend,\s*core,\s*custody-build,\s*custody-journal,\s*custody-adoption,\s*legal\]/,
  );
});

test('both custody artifacts cover the full failed-job rerun window', () => {
  const buildJob = jobSection('custody-build');
  for (const artifact of ['custody-linux-x64', 'custody-linux-sanitized-x64']) {
    const upload = buildJob.split('\n      - ').find(step => step.includes(`name: ${artifact}-`));
    assert.ok(upload, `Missing upload for ${artifact}`);
    assert.match(upload, /retention-days: (?:[3-8][0-9]|90)\s*(?:\r?\n|$)/,
      `${artifact} must survive a partial rerun through day 30`);
  }
});

test('ci-required script rejects failure, cancellation, draft, or unexpected skip across split custody jobs', () => {
  const bash = findBash();
  assert.ok(bash, 'Bash is required to exercise ci-required workflow logic');
  const script = extractCiRequiredScript();

  const runGate = ({
    draft = 'false',
    core = 'success',
    custodyBuild = 'success',
    custodyJournal = 'success',
    custodyAdoption = 'success',
    otherResults = ['success', 'success', 'success', 'success', 'success'],
  }) => {
    const allResults = [...otherResults, core, custodyBuild, custodyJournal, custodyAdoption];
    return spawnSync(bash, ['-c', script], {
      encoding: 'utf8',
      env: {
        CI_DRAFT: draft,
        CI_CORE: core,
        CI_CUSTODY_BUILD: custodyBuild,
        CI_CUSTODY_JOURNAL: custodyJournal,
        CI_CUSTODY_ADOPTION: custodyAdoption,
        CI_RESULTS: allResults.join(' '),
      },
    });
  };

  assert.equal(runGate({}).status, 0, 'All passing jobs must pass ci-required');
  assert.equal(
    runGate({
      core: 'skipped',
      custodyBuild: 'skipped',
      custodyJournal: 'skipped',
      custodyAdoption: 'skipped',
    }).status,
    0,
    'Skipping core and all split custody jobs together must pass ci-required',
  );
  assert.equal(runGate({ draft: 'true' }).status, 1, 'Draft PRs must fail ci-required');

  for (const field of ['custodyBuild', 'custodyJournal', 'custodyAdoption']) {
    assert.equal(runGate({ [field]: 'failure' }).status, 1, `${field}=failure must fail ci-required`);
    assert.equal(runGate({ [field]: 'cancelled' }).status, 1, `${field}=cancelled must fail ci-required`);
    assert.equal(runGate({ [field]: 'skipped' }).status, 1, `${field}=skipped when core=success must fail`);
    assert.equal(
      runGate({
        core: 'skipped',
        custodyBuild: 'skipped',
        custodyJournal: 'skipped',
        custodyAdoption: 'skipped',
        [field]: 'success',
      }).status,
      1,
      `${field}=success when core=skipped must fail`,
    );
  }
});
