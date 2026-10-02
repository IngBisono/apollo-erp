import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const aureusCommit = '070cacc4ec39939ac3ddbf3f62cbad8bbd0000a9';

async function load(relativePath) {
  return readFile(resolve(repositoryRoot, relativePath), 'utf8');
}

function requireText(content, expected, source) {
  if (!content.includes(expected)) {
    throw new Error(`${source} no contiene la decision requerida: ${expected}`);
  }
}

const [readme, plan, platformDecision, licenseDecision, spikeDecision, nodeVersion] =
  await Promise.all([
    load('README.md'),
    load('tasks/plan.md'),
    load('docs/decisions/0001-platform-core-and-reuse-policy.md'),
    load('docs/decisions/0004-licensing-and-provenance.md'),
    load('docs/decisions/0010-platform-spike-baseline.md'),
    load('.node-version'),
  ]);

for (const [source, content] of [
  ['README.md', readme],
  ['tasks/plan.md', plan],
  ['ADR-0010', spikeDecision],
]) {
  requireText(content, aureusCommit, source);
}

requireText(plan, '| Voyant | Excluido del MVP |', 'tasks/plan.md');
requireText(platformDecision, 'Voyant fue evaluado y queda excluido', 'ADR-0001');
requireText(licenseDecision, 'LGPL-3.0-or-later', 'ADR-0004');
requireText(licenseDecision, 'MPL-2.0', 'ADR-0004');
requireText(licenseDecision, 'GPL, AGPL, SSPL, BSL', 'ADR-0004');
requireText(spikeDecision, '**Voyant** queda excluido', 'ADR-0010');

if (nodeVersion.trim() !== '22.23.3') {
  throw new Error(`.node-version inesperado: ${nodeVersion.trim()}`);
}

console.log('Apollo planning baseline verified');
