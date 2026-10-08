import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { assertCompatible } from './compatibility.mjs';
import { checkReferences } from './verification.mjs';

const base = process.argv[2] ?? process.env.APOLLO_CONTRACT_BASE;
assert.match(base ?? '', /^[a-f0-9]{40}$/, 'Use an exact existing base commit, never a moving ref');
const root = fileURLToPath(new URL('../../', import.meta.url));
const path = 'docs/contracts/platform-v1.openapi.json';
const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 2 * 1024 * 1024 }).trim();
assert.equal(git(['rev-parse', '--verify', `${base}^{commit}`]), base, 'Base commit must exist locally');
const current = JSON.parse(readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8'));
checkReferences(current);
const exists = git(['ls-tree', '--name-only', base, '--', path]);
if (!exists) {
  // First addition only. Later PRs compare with their protected base, not a
  // replaceable snapshot committed alongside the candidate they should audit.
  assert.equal(current.info.version, '0.1.0', 'Only the initial draft may lack a prior contract');
  console.log('Initial platform contract: protected base has no API document; no prior-client compatibility claimed');
} else {
  assert.equal(exists, path);
  const previous = JSON.parse(git(['show', `${base}:${path}`]));
  console.log(`Existing operations compatibility verified: ${assertCompatible(previous, current)}`);
}
console.log('Apollo API compatibility verification completed');
