import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import openapiTS, { astToString } from 'openapi-typescript';
import { checkReferences, checkGeneratedTypes } from './verification.mjs';

const mode = process.argv[2];
assert.ok(['--write', '--check'].includes(mode), 'Use --write or --check');
const source = new URL('../../docs/contracts/platform-v1.openapi.json', import.meta.url);
const output = new URL('../../apps/backoffice/src/api/platform-v1.generated.ts', import.meta.url);
const document = JSON.parse(readFileSync(source, 'utf8'));

// No remote reference may turn a local generation into a network/data boundary.
checkReferences(document);
const ast = await openapiTS(document, { cwd: source, immutable: true });
const generated = '/** Generated from platform-v1.openapi.json by openapi-typescript 7.13.0. Do not edit. */\n'
  + astToString(ast);
if (mode === '--write') {
  mkdirSync(new URL('./', output), { recursive: true });
  writeFileSync(output, generated);
  console.log('Apollo platform types generated');
} else {
  checkGeneratedTypes(readFileSync(output, 'utf8'), generated);
  console.log('Apollo generated platform types verified');
}
