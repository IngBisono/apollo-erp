import assert from 'node:assert/strict';

export function checkReferences(document) {
  function visit(value) {
    if (value === null || typeof value !== 'object') return;
    if (value.$ref !== undefined) {
      assert.ok(typeof value.$ref === 'string' && value.$ref.startsWith('#/components/'),
        'Only local component references are allowed');
      assert.ok(value.$ref.slice(2).split('/').reduce((node, part) =>
        node && Object.hasOwn(node, part) ? node[part] : undefined, document),
      `Unresolved reference: ${value.$ref}`);
    }
    for (const child of Object.values(value)) visit(child);
  }
  visit(document);
}

export function checkGeneratedTypes(actual, expected) {
  assert.equal(actual.replaceAll('\r\n', '\n'), expected,
    'Generated platform types are stale; run npm run generate in tools/api-contracts');
}
