import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { anonymousWithoutAccept } from '../identity/anonymous-request.mjs';

test('anonymous control truly omits Accept, cookies and credentials and does not redirect', async () => {
  let requests = 0;
  const server = createServer((input, output) => {
    requests++;
    assert.equal(input.headers.accept, undefined);
    assert.equal(input.headers.cookie, undefined);
    assert.equal(input.headers.authorization, undefined);
    output.writeHead(302, { Location: 'https://example.invalid', 'Content-Type': 'application/json' });
    output.end('{"control":true}');
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  try {
    const response = await anonymousWithoutAccept(`http://127.0.0.1:${server.address().port}/api/apollo/v1/identity`);
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), 'https://example.invalid');
    assert.deepEqual(await response.json(), { control: true });
    assert.equal(requests, 1);
  } finally { await new Promise(done => server.close(done)); }
});

test('anonymous control rejects oversized responses and external or credentialed targets', async () => {
  for (const url of ['https://example.invalid', 'http://127.0.0.1', 'http://localhost:8080',
    'http://user:private@127.0.0.1:8080', 'http://127.0.0.1:8080/?token=private', 'http://127.0.0.1:8080/#private'])
    assert.throws(() => anonymousWithoutAccept(url), /owned loopback endpoint/);
  const server = createServer((input, output) => { output.writeHead(401); output.end('x'.repeat(4097)); });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  try {
    await assert.rejects(anonymousWithoutAccept(`http://127.0.0.1:${server.address().port}/`), /control unavailable/);
  } finally { await new Promise(done => server.close(done)); }
});

test('anonymous control enforces a total deadline even while a response keeps arriving', { timeout: 22000 }, async () => {
  let chunks = 0;
  const server = createServer((input, output) => {
    output.writeHead(401);
    const drip = setInterval(() => { chunks++; output.write('x'); }, 100);
    output.once('close', () => clearInterval(drip));
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const started = performance.now();
  try {
    await assert.rejects(anonymousWithoutAccept(`http://127.0.0.1:${server.address().port}/`), /control unavailable/);
    assert.ok(chunks > 10, 'The response must keep delivering data, not merely remain idle');
    assert.ok(chunks < 4096, 'The deadline, not the size limit, must end the control');
    const elapsed = performance.now() - started;
    assert.ok(elapsed >= 14000 && elapsed < 20000, 'The complete request must end at its absolute deadline');
  } finally {
    server.closeAllConnections();
    await new Promise(done => server.close(done));
  }
});
