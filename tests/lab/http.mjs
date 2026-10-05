import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const contract = JSON.parse(readFileSync(new URL('../../docs/contracts/lab-v1.openapi.json', import.meta.url), 'utf8'));

// Limited oracle for this contract's schema vocabulary. Unknown keywords fail closed.
function validate(value, schema) {
  if (schema.$ref) return validate(value, schema.$ref.split('/').slice(1).reduce((node, key) => node[key], contract));
  for (const key of Object.keys(schema)) {
    assert.ok(['type', 'description', 'additionalProperties', 'required', 'properties', 'items', 'maxItems',
      'minimum', 'maximum', 'minLength', 'maxLength', 'pattern', 'x-utf16-minLength', 'x-utf16-maxLength'].includes(key), `Unsupported schema keyword ${key}`);
  }
  if (schema.type === 'object') {
    assert.ok(value && typeof value === 'object' && !Array.isArray(value));
    for (const key of schema.required ?? []) assert.ok(Object.hasOwn(value, key), `Missing ${key}`);
    for (const [key, item] of Object.entries(value)) {
      assert.ok(Object.hasOwn(schema.properties, key), `Unexpected ${key}`);
      validate(item, schema.properties[key]);
    }
  } else if (schema.type === 'array') {
    assert.ok(Array.isArray(value) && value.length <= schema.maxItems);
    for (const item of value) validate(item, schema.items);
  } else if (schema.type === 'integer') {
    assert.ok(Number.isSafeInteger(value) && value >= schema.minimum && value <= schema.maximum);
  } else if (schema.type === 'string') {
    assert.equal(typeof value, 'string');
    if (schema.pattern) assert.match(value, new RegExp(schema.pattern));
    if (schema.minLength) assert.ok([...value].length >= schema.minLength);
    if (schema.maxLength) assert.ok([...value].length <= schema.maxLength);
    if (schema['x-utf16-minLength']) assert.ok(value.length >= schema['x-utf16-minLength']);
    if (schema['x-utf16-maxLength']) assert.ok(value.length <= schema['x-utf16-maxLength']);
  } else assert.fail(`Unsupported type ${schema.type}`);
}

export async function checkHttp(base, peer) {
  const path = '/api/lab/v1/zones';
  const headers = { 'X-Apollo-Lab': '1', 'Content-Type': 'application/json' };
  // Positive control ensures malformed response absence cannot accidentally pass.
  assert.throws(() => validate({ id: 'x', code: 'AA', name: 'Demo' }, contract.components.schemas.Zone));
  async function request(method, suffix, body, status, override = {}) {
    const response = await fetch(base + path + suffix, {
      method, headers: { ...headers, ...override }, body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
    assert.equal(response.status, status, `${method} ${suffix}`);
    const value = await response.json();
    const operation = contract.paths[path + (suffix.startsWith('/') ? '/{id}' : '')][method.toLowerCase()];
    const schema = status >= 400 ? { $ref: '#/components/schemas/Error' }
      : operation.responses[status].content['application/json'].schema;
    validate(value, schema);
    return value;
  }
  await request('GET', '', undefined, 200);
  for (const hidden of ['/admin', '/api/admin/users', '/.env', '/apps/core/.env', '/modules/Apollo/Lab/database/schema.sql']) {
    assert.equal((await fetch(base + hidden, { headers, signal: AbortSignal.timeout(15000) })).status, 404);
  }
  for (const page of ['0', '101', '-1', 'abc', '1.5', '1e0', '1&page[]=2']) {
    await request('GET', `?page=${page}`, undefined, 422);
  }
  for (const input of [null, [], {}, { code: 'AA', name: 'Demo', hidden: true },
    { code: 'AA', name: ' Demo' }, { code: 'AA', name: 'Demo\u00a0' },
    { code: 'AA\n', name: 'Demo' }, { code: 'AA', name: '😀'.repeat(41) }]) {
    await request('POST', '', input, 422);
  }
  const zone = await request('POST', '', { code: 'CONTRACT', name: 'Zona contrato' }, 201);
  await request('POST', '', { code: 'UNICODE', name: '😀' }, 201);
  await request('POST', '', { code: 'CONTRACT', name: 'Duplicada' }, 409);
  await request('PUT', `/${zone.id}`, { code: 'CONTRACT', name: 'Otra', version: '1' }, 422);
  await request('PUT', `/${zone.id}`, { code: 'CONTRACT', name: 'Otra', version: 9007199254740991 }, 422);
  await request('PUT', '/missing', { code: 'MISSING', name: 'Otra', version: 1 }, 404);
  const concurrent = await Promise.all(['Primera', 'Segunda'].map((name, index) => fetch((index ? peer : base) + path + '/' + zone.id, {
    method: 'PUT', headers, body: JSON.stringify({ code: zone.code, name, version: 1 }), signal: AbortSignal.timeout(15000),
  })));
  assert.deepEqual(concurrent.map(response => response.status).sort(), [200, 409]);
  const success = await concurrent.find(response => response.status === 200).json();
  validate(success, contract.components.schemas.Zone);
  assert.equal(success.version, 2);
  console.log('Apollo lab HTTP contract verified');
  return success;
}
