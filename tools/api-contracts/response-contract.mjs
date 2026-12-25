import assert from 'node:assert/strict';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { checkReferences } from './verification.mjs';
import { createRequestContract } from './request-contract.mjs';

const methods = new Set(['get', 'post', 'patch', 'put', 'delete', 'options']);
const errorStatuses = new Set([400, 401, 403, 404, 409, 419, 422, 429, 500, 503]);
const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The harness reports operation/status/keyword, never payloads, cookies or tokens.
export function createResponseContract(document, { validateRequests = false } = {}) {
  checkReferences(document);
  const ajv = new Ajv2020({ strict: true, allErrors: false, coerceTypes: false,
    removeAdditional: false, useDefaults: false });
  addFormats(ajv);
  function schema(value) {
    if (value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map(schema);
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [key,
      key === '$ref' ? child.replace('#/components/schemas/', '#/$defs/') : schema(child)]));
  }
  const definitions = schema(document.components.schemas);
  const resolveResponse = response => response.$ref
    ? response.$ref.slice(2).split('/').reduce((node, part) => node[part], document) : response;
  const compileSchema = value => ajv.compile({ $defs: definitions, ...schema(value) });
  // A file has no schema to validate: only its media type is part of the contract.
  const compile = response => {
    const { content } = resolveResponse(response);
    return content['application/json'] ? compileSchema(content['application/json'].schema) : Object.keys(content);
  };
  const observeRequest = validateRequests ? createRequestContract(document, compileSchema) : undefined;
  // As in OpenAPI, a literal path wins over one with a parameter in the same place.
  const parameters = ([path]) => path.split('{').length;
  const entries = Object.entries(document.paths).sort((a, b) => parameters(a) - parameters(b)).map(([path, item]) => ({
    match: new RegExp(`^${path.split('/').map(segment => /^\{[^}]+\}$/.test(segment)
      ? '[^/]+' : escape(segment)).join('/')}/?$`),
    operations: new Map(Object.entries(item).filter(([method]) => methods.has(method))
      .map(([method, operation]) => [method, { id: operation.operationId,
        responses: new Map(Object.entries(operation.responses).map(([status, response]) => [status, compile(response)])) }])),
  }));
  const rejection = compile(document.components.responses.Failure);
  const successes = new Set();
  const failures = new Set();
  const acceptedInputs = new Set();
  const statuses = new Set();
  const transportStatuses = new Set();
  let observations = 0;

  function validate(check, value, operation, status) {
    if (!check(value)) throw new Error(`Contract mismatch: ${operation} status=${status} keyword=${check.errors[0].keyword}`);
  }
  return {
    async observe(url, method, response, request) {
      const entry = entries.find(entry => entry.match.test(new URL(url).pathname));
      if (!entry) return; // Entrypoint guards outside the declared API are tested separately.
      const verb = method.toLowerCase();
      const operation = entry.operations.get(verb === 'head' ? 'get' : verb);
      if (response.status === 413) {
        assert.ok((await response.clone().text()).length === 0, 'Test entrypoint body limit must return no data');
        transportStatuses.add(413);
        return;
      }
      if (!operation) {
        assert.equal(response.status, 405, 'Unsupported method must be rejected');
        validate(rejection, await json(response), 'methodRejection', 405);
        transportStatuses.add(405);
        return;
      }
      const check = operation.responses.get(String(response.status)) ??
        (errorStatuses.has(response.status) ? operation.responses.get('default') : undefined);
      assert.ok(check, `Undeclared response status: ${operation.id} status=${response.status}`);
      if (observeRequest && response.status < 300) {
        await observeRequest(request, operation.id);
        if (verb !== 'head') acceptedInputs.add(operation.id);
      }
      if (verb === 'head') {
        assert.ok((await response.clone().text()).length === 0, 'HEAD must not expose a response body');
        return;
      }
      if (Array.isArray(check)) {
        assert.ok(check.includes(response.headers.get('content-type')), `Undeclared media type: ${operation.id}`);
      } else {
        validate(check, await json(response), operation.id, response.status);
      }
      observations++;
      statuses.add(response.status);
      (response.status < 300 ? successes : failures).add(operation.id);
    },
    assertCoverage() {
      for (const entry of entries) for (const operation of entry.operations.values()) {
        assert.ok(successes.has(operation.id), `Missing real positive response: ${operation.id}`);
        assert.ok(failures.has(operation.id), `Missing real negative response: ${operation.id}`);
        if (observeRequest) assert.ok(acceptedInputs.has(operation.id), `Missing real accepted input: ${operation.id}`);
      }
      for (const status of [401, 403, 404, 409, 419, 422, 429, 500]) {
        assert.ok(statuses.has(status), `Missing real error response: ${status}`);
      }
      for (const status of [405, 413]) assert.ok(transportStatuses.has(status), `Missing transport rejection: ${status}`);
      return { operations: successes.size, observations };
    },
  };
}

async function json(response) {
  assert.ok(/^application\/json(?:;|$)/i.test(response.headers.get('content-type') ?? ''),
    'Application response must declare JSON');
  try { return await response.clone().json(); }
  catch { throw new Error('Application response is not valid JSON'); }
}
