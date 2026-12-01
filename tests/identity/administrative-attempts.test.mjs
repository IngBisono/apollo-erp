import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { administrativeAttempts } from './administrative-attempts.mjs';

const target = { id: 17, membership: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' };

test('negative matrix covers every published administrative operation, not only hidden navigation', () => {
  const contract = JSON.parse(readFileSync(new URL('../../docs/contracts/platform-v1.openapi.json', import.meta.url), 'utf8'));
  const published = Object.entries(contract.paths)
    .filter(([path]) => /\/identity\/(?:memberships|users|security-events|mfa-recovery)(?:\/|$)/.test(path))
    .flatMap(([path, item]) => Object.keys(item).filter(method => ['get', 'post', 'patch', 'put', 'delete'].includes(method))
      .map(method => `${method.toUpperCase()} ${path.replace('/api/apollo/v1', '')}`)).sort();
  const actual = administrativeAttempts(target, 'sales').map(({ method, path }) => `${method} ${path
    .replace(target.membership, '{membership}').replace(`/users/${target.id}/`, '/users/{user}/')}`).sort();
  assert.equal(new Set(actual).size, actual.length);
  assert.deepEqual(actual, published);
  assert.equal(actual.length, 8);
});

test('each matrix run creates fresh command identities and separates read and write bodies', () => {
  const first = administrativeAttempts(target, 'sales');
  const second = administrativeAttempts(target, 'sales');
  const commands = first.filter(attempt => attempt.method !== 'GET');
  assert.equal(commands.length, 4);
  for (const { method, body } of first) {
    if (method === 'GET') assert.equal(body, undefined);
    else assert.match(body.operation_id, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
  }
  const ids = [...commands, ...second.filter(attempt => attempt.method !== 'GET')].map(attempt => attempt.body.operation_id);
  assert.equal(new Set(ids).size, ids.length);
});

test('administrative writes request the actor profile for a different account', () => {
  const actor = { id: 19, email: 'matrix-actor@example.invalid' };
  for (const profile of ['reservations', 'operations', 'sales', 'finance']) {
    const attempts = administrativeAttempts(target, profile);
    const writes = attempts.filter(({ path, method }) =>
      (path.startsWith('/identity/memberships') && method !== 'GET') || path === '/identity/users/invite');
    assert.equal(writes.length, 3);
    for (const { path, body } of writes) {
      assert.equal(body.profile, profile, path);
      if (path === '/identity/users/invite') {
        assert.match(body.email, /@example\.invalid$/);
        assert.notEqual(body.email, actor.email);
      } else {
        assert.equal(body.user_id, target.id);
        assert.notEqual(body.user_id, actor.id);
      }
    }
    assert.equal(attempts.find(({ method }) => method === 'PATCH').path, `/identity/memberships/${target.membership}`);
  }
});
