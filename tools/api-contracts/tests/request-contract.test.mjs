import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createResponseContract } from '../response-contract.mjs';

const document = JSON.parse(readFileSync(new URL('../../../docs/contracts/platform-v1.openapi.json', import.meta.url), 'utf8'));
const base = 'http://127.0.0.1:4000/api/apollo/v1';
const id = '00000000-0000-0000-0000-000000000001';
const headers = { 'X-Apollo-Membership': id, Cookie: 'apollo_session=synthetic',
  'X-CSRF-TOKEN': 'synthetic', 'Content-Type': 'application/json' };
const goodLogin = { email: 'synthetic@example.invalid', password: 'never-log-this-value' };
const session = () => Response.json({ data: { authenticated: true, csrf_token: 'synthetic' } });
const page = () => Response.json({ data: [], page: 1, has_more: false });
const contract = () => createResponseContract(document, { validateRequests: true });
const safeFailure = error => /Request contract mismatch/.test(error.message) && !error.message.includes('never-log-this-value');

test('accepted JSON input is validated without consuming the captured request or response', async () => {
  const oracle = contract();
  const request = new Request(`${base}/session/login`, { method: 'POST', headers, body: JSON.stringify(goodLogin) });
  const response = session();
  await oracle.observe(request.url, request.method, response, request);
  assert.equal((await request.json()).email, goodLogin.email);
  assert.equal((await response.json()).data.authenticated, true);
  await oracle.observe(`${base}/session/login`, 'POST', Response.json({ error: { code: 'invalid_credentials', message: 'Credenciales no válidas.' } }, { status: 422 }),
    new Request(`${base}/session/login`, { method: 'POST', body: '{malformed-negative-input' }));
  assert.throws(() => oracle.assertCoverage(), /Missing real positive response/, 'One accepted request cannot certify all operations');
});

test('accepted requests with invalid bodies or missing CSRF fail without exposing secrets', async () => {
  const oracle = contract();
  for (const [body, requestHeaders] of [[{ ...goodLogin, email: [] }, headers],
    [{ ...goodLogin, operator_id: 'operator-b' }, headers], [goodLogin, { 'Content-Type': 'application/json' }],
    [goodLogin, { ...headers, 'X-CSRF-TOKEN': '' }]]) {
    const request = new Request(`${base}/session/login`, { method: 'POST', headers: requestHeaders, body: JSON.stringify(body) });
    await assert.rejects(oracle.observe(request.url, request.method, session(), request), safeFailure);
  }
  for (const options of [{ headers, body: '{malformed' }, { headers, body: '' },
    { headers: { ...headers, 'Content-Type': 'text/plain' }, body: JSON.stringify(goodLogin) }]) {
    const request = new Request(`${base}/session/login`, { method: 'POST', ...options });
    await assert.rejects(oracle.observe(request.url, request.method, session(), request), safeFailure);
  }
  await assert.rejects(oracle.observe(`${base}/session/login`, 'POST', session()), /captured Request/);
});

test('accepted directory requests require cookie and context, canonical bounded paging and declared filters', async () => {
  const oracle = contract();
  const url = `${base}/identity/memberships`;
  for (const query of ['', '?page=1', '?page=1000']) {
    const request = new Request(`${url}${query}`, { headers: { ...headers, 'X-Apollo-Operator': 'ignored-by-server' } });
    await oracle.observe(request.url, 'GET', page(), request);
  }
  for (const query of ['?page=01', '?page=0', '?page=1001', '?page=1.5', '?page=1e2', '?page=',
    '?page=1&page=2', '?page[]=1', '?operator_id=operator-b']) {
    const request = new Request(`${url}${query}`, { headers });
    await assert.rejects(oracle.observe(request.url, 'GET', page(), request), safeFailure);
  }
  for (const badHeaders of [{}, { ...headers, Cookie: 'another_session=never-log-this-value' },
    { ...headers, Cookie: 'apollo_session=' }, { ...headers, 'X-Apollo-Membership': 'never-log-this-value' }]) {
    const request = new Request(url, { headers: badHeaders });
    await assert.rejects(oracle.observe(url, 'GET', page(), request), safeFailure);
  }
});

test('accepted path parameters and method must match the declared operation', async () => {
  const oracle = contract();
  const history = new Request(`${base}/identity/memberships/${id}/history`, { headers });
  await oracle.observe(history.url, 'GET', page(), history);
  for (const path of ['/identity/memberships/never-log-this-value/history', '/identity/areas/unknown']) {
    const request = new Request(`${base}${path}`, { headers });
    await assert.rejects(oracle.observe(request.url, 'GET', page(), request), safeFailure);
  }
  const request = new Request(`${base}/identity/memberships`, { method: 'POST', headers });
  await assert.rejects(oracle.observe(request.url, 'GET', page(), request), safeFailure);
});

test('accepted numeric user paths validate canonical text against the integer schema', async () => {
  const oracle = contract();
  const response = () => Response.json({ data: { user_id: 1, revision: 0, pending: false } });
  const request = new Request(`${base}/identity/users/1/mfa-recovery`, { headers });
  await oracle.observe(request.url, 'GET', response(), request);
  for (const user of ['01', '0', '1.5', '1e2', '2147483648', '9007199254740993']) {
    const bad = new Request(`${base}/identity/users/${user}/mfa-recovery`, { headers });
    await assert.rejects(oracle.observe(bad.url, 'GET', response(), bad), safeFailure);
  }
});

test('operations without a declared body reject nonempty input and preserve empty requests', async () => {
  const oracle = contract();
  const url = `${base}/session/logout`;
  for (const body of [undefined, '']) {
    const request = new Request(url, { method: 'POST', headers, body });
    await oracle.observe(url, 'POST', session(), request);
    assert.equal(await request.text(), '');
  }
  for (const body of ['{}', ' ', '{malformed', JSON.stringify({ secret: 'never-log-this-value' })]) {
    const request = new Request(url, { method: 'POST', headers, body });
    await assert.rejects(oracle.observe(url, 'POST', session(), request), error =>
      safeFailure(error) && error.message.includes('location=body undeclared'));
    assert.equal(await request.text(), body, 'Oracle must not consume the captured request');
  }
});

test('operations list accepts mode filter without type and rejects unknown modes', async () => {
  const oracle = contract();
  const listPage = Response.json({
    data: [],
    page: 1,
    has_more: false,
    as_of: '2033-02-02T08:00:00-04:00',
    indicators: null,
    assignees: [],
  });
  for (const mode of ['private', 'shared']) {
    const request = new Request(`${base}/operations/services?date=2033-02-02&mode=${mode}`, { headers });
    await oracle.observe(request.url, 'GET', listPage.clone(), request);
  }
  const invalid = new Request(`${base}/operations/services?date=2033-02-02&mode=vip`, { headers });
  await assert.rejects(oracle.observe(invalid.url, 'GET', listPage.clone(), invalid), safeFailure);
});
