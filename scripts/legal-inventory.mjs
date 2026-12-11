import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { components, json, lockPaths } from './legal/graphs.mjs';
import { sha256, archive } from './legal/archives.mjs';
import { buildInventory, cycloneDx } from './legal/inventory.mjs';
import { reusedFragments } from './legal/fragments.mjs';
import { embeddedComponents } from './legal/embedded.mjs';
import { assertCheckout, assertCoreComposition, root } from './core/runtime.mjs';

if (!['--write', '--check', '--verify-sources'].includes(process.argv[2])) throw new Error('Use --write, --check or --verify-sources');
assertCheckout(); assertCoreComposition();
const evidence = json(resolve(root, 'docs/licensing/notice-evidence.json'));
const policy = json(resolve(root, 'config/licensing-policy.json'));
const items = components();
items.push(...reusedFragments.map(({ component, sourceFiles }) => ({ ...component, ...(sourceFiles ? { sourceFiles } : {}) })));
items.push(...embeddedComponents.map(({ component }) => component));
const inputs = [...lockPaths, 'config/licensing-policy.json', 'config/legal-source-pins.json', 'docs/licensing/notice-evidence.json', 'scripts/legal/fragments.mjs']
  .concat('scripts/legal/embedded.mjs')
  .map(path => ({ path, sha256: sha256(readFileSync(resolve(root, path))) }));
const inventory = { ...buildInventory(items, evidence, policy, root), inputs };
const outputs = [
  ['docs/licensing/inventory.json', inventory],
  ['docs/licensing/apollo-m0-sbom.cdx.json', cycloneDx(inventory, inputs)],
];
for (const [path, value] of outputs) {
  const encoded = JSON.stringify(value, null, 2) + '\n';
  if (process.argv[2] === '--write') writeFileSync(resolve(root, path), encoded);
  else assert.equal(readFileSync(resolve(root, path), 'utf8').replaceAll('\r\n', '\n'), encoded, `Generated artifact differs: ${path}`);
}
if (process.argv[2] === '--verify-sources') {
  const seen = new Set();
  for (const record of evidence.records.filter(record => record.sourceUrl)) {
    if (seen.has(record.sourceUrl)) continue;
    const path = await archive(record.sourceUrl);
    assert.equal(sha256(readFileSync(path)), record.sourceSha256, `Source archive changed: ${record.id}`);
    seen.add(record.sourceUrl);
  }
  console.log(`Corresponding source archives verified: ${seen.size}`);
}
if (inventory.findings.length) {
  for (const finding of inventory.findings) console.error(`BLOCKED ${finding.id}: ${finding.errors.join('; ')}`);
  console.error(`Apollo legal inventory blocked: ${inventory.findings.length} of ${items.length} components`);
  process.exitCode = 1;
} else console.log(`Apollo legal inventory verified: ${items.length} components`);
