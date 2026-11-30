import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { renderDocumentation } from './documentation.mjs';

const mode = process.argv[2];
assert.ok(['--write', '--check'].includes(mode), 'Use --write or --check');
const document = JSON.parse(readFileSync(new URL('../../docs/contracts/platform-v1.openapi.json', import.meta.url), 'utf8'));
const styles = ['../../apps/backoffice/src/theme/tokens.css', '../../apps/backoffice/src/styles.css', './documentation.css']
  .map(path => readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll('\r\n', '\n')).join('\n');
const output = new URL('../../apps/backoffice/public/api-docs/index.html', import.meta.url);
const generated = renderDocumentation(document, styles);
if (mode === '--write') {
  mkdirSync(new URL('./', output), { recursive: true });
  writeFileSync(output, generated);
  console.log('Apollo API documentation generated');
} else {
  assert.equal(readFileSync(output, 'utf8').replaceAll('\r\n', '\n'), generated, 'API documentation is stale');
  console.log('Apollo API documentation generation verified');
}
