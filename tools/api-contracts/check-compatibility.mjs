import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkCompatibility, validateExemptPrefixes } from './compatibility.mjs';
import { checkReferences } from './verification.mjs';

const CONTRACT_PATH = 'docs/contracts/platform-v1.openapi.json';
const PREFIXES_PATH = 'tools/api-contracts/development-prefixes.json';

export function verifyBaseCompatibility(base, root = fileURLToPath(new URL('../../', import.meta.url))) {
  assert.match(base ?? '', /^[a-f0-9]{40}$/, 'Use an exact existing base commit, never a moving ref');
  const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 2 * 1024 * 1024 }).trim();
  assert.equal(git(['rev-parse', '--verify', `${base}^{commit}`]), base, 'Base commit must exist locally');
  const current = JSON.parse(readFileSync(resolve(root, CONTRACT_PATH), 'utf8'));
  checkReferences(current);
  const exists = git(['ls-tree', '--name-only', base, '--', CONTRACT_PATH]);
  if (!exists) {
    // First addition only. Later PRs compare with their protected base, not a
    // replaceable snapshot committed alongside the candidate they should audit.
    assert.equal(current.info.version, '0.1.0', 'Only the initial draft may lack a prior contract');
    return { initial: true, checked: 0, exempted: [] };
  }
  assert.equal(exists, CONTRACT_PATH);
  const previous = JSON.parse(git(['show', `${base}:${CONTRACT_PATH}`]));
  // Exempt prefixes are loaded strictly from the protected base commit so a PR
  // cannot add a new prefix to exempt its own changes in the same diff.
  const hasBasePrefixes = git(['ls-tree', '--name-only', base, '--', PREFIXES_PATH]) === PREFIXES_PATH;
  const exemptPrefixes = hasBasePrefixes
    ? validateExemptPrefixes(JSON.parse(git(['show', `${base}:${PREFIXES_PATH}`])))
    : [];
  const { checked, exempted } = checkCompatibility(previous, current, { exemptPrefixes });
  return { initial: false, checked, exempted };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const base = process.argv[2] ?? process.env.APOLLO_CONTRACT_BASE;
  const result = verifyBaseCompatibility(base);
  if (result.initial) {
    console.log('Initial platform contract: protected base has no API document; no prior-client compatibility claimed');
  } else {
    console.log(`Existing operations compatibility verified: ${result.checked}`);
    if (result.exempted.length > 0) {
      console.log(`In-development operations exempted by base (${base.slice(0, 7)}): ${result.exempted.length}`);
      for (const operation of result.exempted) {
        console.log(`  exempt: ${operation}`);
      }
    }
  }
  console.log('Apollo API compatibility verification completed');
}
