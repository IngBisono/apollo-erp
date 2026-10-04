import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const app = fileURLToPath(new URL('../apps/backoffice/', import.meta.url));
const output = fileURLToPath(new URL('../docs/audits/backoffice-sbom.cdx.json', import.meta.url));
// Fixed command; npm's generator reads only the locked graph, not a source scan.
const bom = JSON.parse(execSync('npm sbom --sbom-format=cyclonedx --package-lock-only', {
  cwd: app, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024,
}));
delete bom.serialNumber;
delete bom.metadata.timestamp;
const encoded = JSON.stringify(bom, null, 2) + '\n';
if (process.argv.includes('--check')) {
  assert.equal(readFileSync(output, 'utf8').replaceAll('\r\n', '\n'), encoded, 'Frontend SBOM differs from lock');
  console.log('Frontend SBOM verified');
} else {
  writeFileSync(output, encoded);
  console.log('Frontend SBOM generated');
}
