import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { assertCompatible } from '../compatibility.mjs';

const document = JSON.parse(readFileSync(new URL('../../../docs/contracts/platform-v1.openapi.json', import.meta.url), 'utf8'));

test('new operations and unused schemas do not change existing contracts', () => {
  const next = structuredClone(document);
  next.info.version = '0.1.1';
  next.paths['/api/apollo/v1/future'] = { get: { ...next.paths['/api/apollo/v1/session'].get, operationId: 'future' } };
  next.components.schemas.Unused = { type: 'string' };
  const measured = Object.values(document.paths).flatMap(item => Object.values(item)).filter(item => item.operationId).length;
  assert.equal(assertCompatible(document, next), measured);
});

test('removed routes, changed authentication, CSRF, paging and referenced schemas fail closed', () => {
  const changes = [
    next => { delete next.paths['/api/apollo/v1/session']; },
    next => { next.security = []; },
    next => { next.components.securitySchemes.ApolloSession.name = 'other_cookie'; },
    next => { next.components.parameters.Csrf.required = false; },
    next => { next.components.schemas.LoginInput.properties.password = { type: 'integer' }; },
    next => { next.components.schemas.SecurityEventPage.properties.data.maxItems = 250; },
    next => { next.components.responses.Failure.content['application/json'].schema = { type: 'string' }; },
    next => { next.paths['/api/apollo/v1/session/login'].post.description = 'Automatically retry'; },
    next => { delete next.paths['/api/apollo/v1/session/login'].post.responses.default; },
  ];
  for (const change of changes) {
    const next = structuredClone(document);
    change(next);
    assert.throws(() => assertCompatible(document, next), /removed|changed/);
  }
});

test('recursive referenced schemas are compared without recursion overflow', () => {
  const recursive = structuredClone(document);
  recursive.components.schemas.SessionResponse = { type: 'object', properties: {
    next: { $ref: '#/components/schemas/SessionResponse' },
  } };
  assertCompatible(recursive, structuredClone(recursive));
  const changed = structuredClone(recursive);
  changed.components.schemas.SessionResponse.required = ['next'];
  assert.throws(() => assertCompatible(recursive, changed), /Referenced contract changed/);
});
