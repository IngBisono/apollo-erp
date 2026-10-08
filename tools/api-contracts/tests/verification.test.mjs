import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkReferences, checkGeneratedTypes } from '../verification.mjs';

test('generation rejects external, missing and inherited references before invoking the generator', () => {
  const schema = { components: { schemas: { Known: { type: 'string' } } },
    paths: { schema: { $ref: '#/components/schemas/Known' } } };
  checkReferences(schema);
  for (const reference of ['https://example.invalid/secret.json', '../secret.json',
    '#/components/schemas/Missing', '#/components/schemas/toString', null, 42]) {
    assert.throws(() => checkReferences({ ...schema, paths: { schema: { $ref: reference } } }));
  }
});

test('generation accepts identical LF/CRLF bytes and rejects stale or appended types', () => {
  const generated = 'export interface paths {}\n';
  checkGeneratedTypes(generated, generated);
  checkGeneratedTypes(generated.replaceAll('\n', '\r\n'), generated);
  for (const stale of ['', 'export interface paths { unsafe: string }\n', `${generated}// stale\n`]) {
    assert.throws(() => checkGeneratedTypes(stale, generated), /types are stale/);
  }
});
