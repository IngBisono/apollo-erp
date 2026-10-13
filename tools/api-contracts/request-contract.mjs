import assert from 'node:assert/strict';

const methods = new Set(['get', 'post', 'patch', 'put', 'delete', 'options']);
const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Called only for accepted responses. Deliberately invalid negative-test input
// must reach the real server, not be rejected by its own test harness first.
export function createRequestContract(document, compile) {
  const resolve = value => value.$ref
    ? value.$ref.slice(2).split('/').reduce((node, part) => node[part], document) : value;
  const operations = new Map();
  for (const [path, item] of Object.entries(document.paths)) {
    const names = [];
    const pattern = path.split('/').map(segment => {
      if (!/^\{[^}]+\}$/.test(segment)) return escape(segment);
      names.push(segment.slice(1, -1));
      return '([^/]+)';
    }).join('/');
    for (const [method, operation] of Object.entries(item).filter(([method]) => methods.has(method))) {
      const parameters = [...(item.parameters ?? []), ...(operation.parameters ?? [])].map(resolve)
        .map(parameter => ({ ...parameter, validate: compile(parameter.schema) }));
      const body = operation.requestBody ? resolve(operation.requestBody) : undefined;
      operations.set(operation.operationId, { method, parameters, names, match: new RegExp(`^${pattern}/?$`),
        security: operation.security ?? document.security ?? [],
        body: body ? { required: body.required, validate: compile(body.content['application/json'].schema) } : undefined });
    }
  }
  function validate(check, value, id, location) {
    if (!check(value)) throw new Error(`Request contract mismatch: ${id} location=${location} keyword=${check.errors[0].keyword}`);
  }
  return async (request, id) => {
    assert.ok(request instanceof Request, 'Accepted input conformance requires a captured Request');
    const operation = operations.get(id);
    assert.ok(operation, 'Input operation must be declared');
    assert.ok(request.method.toLowerCase() === operation.method ||
      (request.method === 'HEAD' && operation.method === 'get'), `Request contract mismatch: ${id} location=method`);
    const url = new URL(request.url);
    const matched = operation.match.exec(url.pathname);
    assert.ok(matched, `Request contract mismatch: ${id} location=path`);
    const pathValues = Object.fromEntries(operation.names.map((name, index) => {
      try { return [name, decodeURIComponent(matched[index + 1])]; }
      catch { throw new Error(`Request contract mismatch: ${id} location=path encoding`); }
    }));
    for (const parameter of operation.parameters) {
      let value = parameter.in === 'header' ? request.headers.get(parameter.name)
        : parameter.in === 'path' ? pathValues[parameter.name] : url.searchParams.get(parameter.name);
      if (value === null || value === undefined) {
        assert.ok(!parameter.required, `Request contract mismatch: ${id} location=${parameter.in} required`);
        continue;
      }
      if (parameter.in === 'query') {
        assert.ok(url.searchParams.getAll(parameter.name).length === 1, `Request contract mismatch: ${id} location=query duplicate`);
      }
      if (['query', 'path'].includes(parameter.in) && parameter.schema.type === 'integer') {
        assert.ok(/^[1-9][0-9]*$/.test(value), `Request contract mismatch: ${id} location=${parameter.in} canonical integer`);
        value = Number(value);
        assert.ok(Number.isSafeInteger(value), `Request contract mismatch: ${id} location=${parameter.in} safe integer`);
      }
      validate(parameter.validate, value, id, parameter.in);
    }
    const queryNames = operation.parameters.filter(parameter => parameter.in === 'query').map(parameter => parameter.name);
    if (queryNames.length) assert.ok([...url.searchParams.keys()].every(name => queryNames.includes(name)),
      `Request contract mismatch: ${id} location=query unknown filter`);
    if (operation.security.length) {
      const cookies = (request.headers.get('cookie') ?? '').split(';').map(value => value.trim());
      assert.ok(operation.security.some(requirement => Object.keys(requirement).every(name => {
        const scheme = document.components.securitySchemes[name];
        assert.ok(scheme?.type === 'apiKey' && scheme.in === 'cookie', 'Only declared session-cookie authentication is supported');
        return cookies.some(cookie => cookie.startsWith(`${scheme.name}=`) && cookie.length > scheme.name.length + 1);
      })), `Request contract mismatch: ${id} location=session cookie`);
    }
    const text = await request.clone().text();
    if (!operation.body) {
      assert.equal(text.length, 0, `Request contract mismatch: ${id} location=body undeclared`);
    } else {
      if (!text.length && !operation.body.required) return;
      assert.ok(/^application\/json(?:;|$)/i.test(request.headers.get('content-type') ?? ''),
        `Request contract mismatch: ${id} location=body content type`);
      let body;
      try { body = JSON.parse(text); }
      catch { throw new Error(`Request contract mismatch: ${id} location=body invalid JSON`); }
      validate(operation.body.validate, body, id, 'body');
    }
  };
}
