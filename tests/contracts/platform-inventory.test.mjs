import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { php, root, run } from '../../scripts/core/runtime.mjs';

const contract = JSON.parse(readFileSync(resolve(root, 'docs/contracts/platform-v1.openapi.json'), 'utf8'));
const methods = ['get', 'post', 'patch', 'put', 'delete', 'options', 'head'];
function operations(document) {
  return Object.entries(document.paths).flatMap(([path, item]) =>
    Object.entries(item).filter(([method]) => methods.includes(method))
      .map(([method, operation]) => ({ route: `${method} ${path}`, operation })));
}
function references(document) {
  function visit(value) {
    if (value === null || typeof value !== 'object') return;
    if (value.$ref !== undefined) {
      assert.ok(value.$ref.startsWith('#/components/'), 'Only repository-contained references');
      const target = value.$ref.slice(2).split('/').reduce((node, segment) => node?.[segment], document);
      assert.ok(target && typeof target === 'object', `Unresolved reference ${value.$ref}`);
    }
    for (const child of Object.values(value)) visit(child);
  }
  visit(document);
}

test('every declared schema reference resolves and missing refs fail', () => {
  assert.equal(contract.openapi, '3.1.0');
  references(contract);
  const broken = structuredClone(contract);
  broken.components.schemas.SessionResponse = { $ref: '#/components/schemas/Missing' };
  assert.throws(() => references(broken), /Unresolved reference/);
});

test('contract matches the actual Laravel route inventory, not a copied route count', () => {
  const output = run(php, [resolve(root, 'tests/contracts/route-inventory.php')], { env: {
    ...process.env, APP_ENV: 'testing', APP_DEBUG: 'false', APP_KEY: `base64:${randomBytes(32).toString('base64')}`,
    APP_CONFIG_CACHE: `bootstrap/cache/apollo-contract-${randomUUID()}.php`, APOLLO_OPERATOR_ID: 'operator-a',
    DB_CONNECTION: 'sqlite', DB_DATABASE: ':memory:', DB_URL: '', DATABASE_URL: '',
    CACHE_STORE: 'array', SESSION_DRIVER: 'array', QUEUE_CONNECTION: 'sync', MAIL_MAILER: 'array',
  } });
  const actual = JSON.parse(output);
  const declared = operations(contract).map(entry => entry.route).sort();
  assert.deepEqual(declared, actual);
  assert.throws(() => assert.deepEqual(declared.slice(1), actual), 'Missing-route positive control');
});

test('operations declare unique identities, response contracts and CSRF for mutations', () => {
  const entries = operations(contract);
  assert.equal(new Set(entries.map(entry => entry.operation.operationId)).size, entries.length);
  for (const { route, operation } of entries) {
    assert.ok(operation.description.length > 40, `${route} must explain its scope and retry policy`);
    assert.ok(operation.responses.default.$ref);
    const success = Object.entries(operation.responses).filter(([status]) => /^2\d\d$/.test(status));
    assert.equal(success.length, 1);
    const type = route.endsWith('/pdf') ? 'application/pdf'
      : route.endsWith('/finance/entries/export') ? 'text/csv; charset=UTF-8' : 'application/json';
    assert.deepEqual(Object.keys(success[0][1].content), [type]);
    assert.ok(Object.values(success[0][1].content)[0].schema);
    if (!route.startsWith('get ')) {
      assert.ok(operation.parameters.some(parameter => parameter.$ref === '#/components/parameters/Csrf'));
    }
  }
  assert.equal(contract.components.securitySchemes.ApolloSession.in, 'cookie');
  assert.equal(contract.components.securitySchemes.ApolloSession.name, 'apollo_session');
  assert.equal(contract.components.schemas.SecurityEvent.additionalProperties, false);
  assert.deepEqual(contract.components.schemas.SecurityEvent.required, ['id', 'user_id', 'event', 'occurred_at']);
  assert.equal(contract.components.schemas.SecurityEventPage.properties.data.maxItems, 25);
});
