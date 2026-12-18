import assert from 'node:assert/strict';
import { checkReferences } from './verification.mjs';

const verbs = new Set(['get', 'post', 'patch', 'put', 'delete', 'options']);
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
}

export function validateExemptPrefixes(prefixes) {
  assert.ok(Array.isArray(prefixes), 'Development prefix list must be a JSON array');
  for (const prefix of prefixes) {
    assert.equal(typeof prefix, 'string', 'Development prefix must be a string');
    assert.match(prefix, /^\/api\/apollo\/v1\/[a-z0-9-]+\/$/, `Invalid development prefix: ${prefix}`);
  }
  assert.equal(new Set(prefixes).size, prefixes.length, 'Duplicate development prefixes are forbidden');
  return prefixes;
}

export function isExemptPath(path, exemptPrefixes) {
  return exemptPrefixes.some(prefix => path.startsWith(prefix) || path === prefix.slice(0, -1));
}

function dependencies(document, value, found = new Map()) {
  if (value === null || typeof value !== 'object') return found;
  if (value.$ref && !found.has(value.$ref)) {
    const target = value.$ref.slice(2).split('/').reduce((node, part) => node[part], document);
    found.set(value.$ref, target); // Register first: recursive schemas remain bounded.
    dependencies(document, target, found);
  }
  for (const child of Object.values(value)) dependencies(document, child, found);
  return found;
}

function effectiveOperation(document, item, operation) {
  return { ...operation, parameters: [...(item.parameters ?? []), ...(operation.parameters ?? [])],
    security: operation.security ?? document.security ?? [],
    servers: operation.servers ?? item.servers ?? document.servers ?? [] };
}

// Fail closed for changes to an existing observable contract. New operations or
// unused components are additive. Even apparently safe edits need review when
// closed JSON schemas, auth or prose retry policies could affect existing clients.
// Operations matched by base-only in-development prefixes may change or be removed
// during Tranche 1, while shared schemas referenced by frozen operations stay checked.
export function checkCompatibility(previous, current, { exemptPrefixes = [] } = {}) {
  const prefixes = validateExemptPrefixes(exemptPrefixes);
  checkReferences(previous);
  checkReferences(current);
  assert.equal(current.openapi, previous.openapi, 'OpenAPI dialect changed');
  let checked = 0;
  const exempted = [];
  for (const [path, item] of Object.entries(previous.paths)) {
    const exempt = isExemptPath(path, prefixes);
    for (const [verb, operation] of Object.entries(item).filter(([verb]) => verbs.has(verb))) {
      if (exempt) {
        exempted.push(`${verb} ${path} (${operation.operationId})`);
        continue;
      }
      const nextItem = current.paths[path];
      assert.ok(nextItem?.[verb], `Existing operation removed: ${verb} ${path}`);
      const before = effectiveOperation(previous, item, operation);
      const after = effectiveOperation(current, nextItem, nextItem[verb]);
      assert.deepEqual(canonical(after), canonical(before), `Existing operation changed: ${operation.operationId}`);
      const beforeDependencies = dependencies(previous, before);
      const afterDependencies = dependencies(current, after);
      for (const [reference, schema] of beforeDependencies) {
        assert.deepEqual(canonical(afterDependencies.get(reference)), canonical(schema),
          `Referenced contract changed: ${operation.operationId} ${reference}`);
      }
      checked++;
    }
  }
  for (const [name, scheme] of Object.entries(previous.components.securitySchemes ?? {})) {
    assert.deepEqual(canonical(current.components.securitySchemes?.[name]), canonical(scheme),
      `Authentication scheme changed: ${name}`);
  }
  assert.ok(checked > 0, 'Compatibility baseline has no frozen operations');
  return { checked, exempted };
}

export function assertCompatible(previous, current, options = {}) {
  return checkCompatibility(previous, current, options).checked;
}
