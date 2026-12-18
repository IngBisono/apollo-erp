import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { verifyBaseCompatibility } from '../check-compatibility.mjs';
import { assertCompatible, checkCompatibility } from '../compatibility.mjs';

const document = JSON.parse(readFileSync(new URL('../../../docs/contracts/platform-v1.openapi.json', import.meta.url), 'utf8'));
const developmentPrefixes = JSON.parse(readFileSync(new URL('../development-prefixes.json', import.meta.url), 'utf8'));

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

test('in-development prefixes allow changes and removals while frozen routes still fail', () => {
  const next = structuredClone(document);
  next.paths['/api/apollo/v1/catalog/zones'].get.summary = 'Changed during Tranche 1';
  next.paths['/api/apollo/v1/reservations'].get.description = 'Revised collection description during Tranche 1';
  delete next.paths['/api/apollo/v1/parties/agencies/{id}'];

  const result = checkCompatibility(document, next, { exemptPrefixes: developmentPrefixes });
  assert.ok(result.checked > 0);
  assert.ok(result.exempted.includes('get /api/apollo/v1/catalog/zones (listCatalogZones)'));
  assert.ok(result.exempted.includes('get /api/apollo/v1/reservations (listReservations)'));
  assert.ok(result.exempted.includes('get /api/apollo/v1/parties/agencies/{id} (getPartyAgency)'));

  const frozenChange = structuredClone(next);
  frozenChange.paths['/api/apollo/v1/session'].get.summary = 'Cannot alter frozen session route';
  assert.throws(() => checkCompatibility(document, frozenChange, { exemptPrefixes: developmentPrefixes }),
    /Existing operation changed: getSession/);
});

test('schemas shared between exempt and frozen operations remain checked', () => {
  const next = structuredClone(document);
  // Used by both catalog/parties/reservations and frozen session/identity endpoints.
  next.components.schemas.ApiError.properties.error.properties.message.maxLength = 512;
  assert.throws(() => checkCompatibility(document, next, { exemptPrefixes: developmentPrefixes }),
    /Referenced contract changed/);

  const uuidChange = structuredClone(document);
  uuidChange.components.schemas.Uuid.pattern = '^[a-f0-9-]+$';
  assert.throws(() => checkCompatibility(document, uuidChange, { exemptPrefixes: developmentPrefixes }),
    /Referenced contract changed/);
});

test('prefixes added in the candidate PR never exempt changes from the base comparison', () => {
  const repo = mkdtempSync(resolve(tmpdir(), 'apollo-compat-test-'));
  const runGit = args => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
  const writeRepoFile = (rel, contents) => {
    const full = resolve(repo, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, contents);
  };
  try {
    runGit(['init']);
    runGit(['config', 'user.email', 'test@example.invalid']);
    runGit(['config', 'user.name', 'Test']);

    // Base commit WITHOUT development-prefixes.json: adding it in PR exempts nothing.
    writeRepoFile('docs/contracts/platform-v1.openapi.json', JSON.stringify(document));
    runGit(['add', '.']);
    runGit(['commit', '-m', 'base without prefix list']);
    const baseWithoutList = runGit(['rev-parse', 'HEAD']);

    const modifiedCatalog = structuredClone(document);
    modifiedCatalog.paths['/api/apollo/v1/catalog/zones'].get.summary = 'Self-exempted attempt';
    writeRepoFile('docs/contracts/platform-v1.openapi.json', JSON.stringify(modifiedCatalog));
    writeRepoFile('tools/api-contracts/development-prefixes.json', JSON.stringify(['/api/apollo/v1/catalog/']));
    assert.throws(() => verifyBaseCompatibility(baseWithoutList, repo), /Existing operation changed: listCatalogZones/);

    // Base commit WITH only /catalog/: PR adding /session/ cannot self-exempt /session/.
    writeRepoFile('docs/contracts/platform-v1.openapi.json', JSON.stringify(document));
    writeRepoFile('tools/api-contracts/development-prefixes.json', JSON.stringify(['/api/apollo/v1/catalog/']));
    runGit(['add', '.']);
    runGit(['commit', '-m', 'base with catalog prefix']);
    const baseWithCatalog = runGit(['rev-parse', 'HEAD']);

    const modifiedSession = structuredClone(document);
    modifiedSession.paths['/api/apollo/v1/catalog/zones'].get.summary = 'Allowed from base';
    modifiedSession.paths['/api/apollo/v1/session'].get.summary = 'Forbidden self-added prefix';
    writeRepoFile('docs/contracts/platform-v1.openapi.json', JSON.stringify(modifiedSession));
    writeRepoFile('tools/api-contracts/development-prefixes.json', JSON.stringify(['/api/apollo/v1/catalog/', '/api/apollo/v1/session/']));
    assert.throws(() => verifyBaseCompatibility(baseWithCatalog, repo), /Existing operation changed: getSession/);

    // Reverting session change leaves only the base-authorized catalog change, which passes.
    modifiedSession.paths['/api/apollo/v1/session'].get.summary = document.paths['/api/apollo/v1/session'].get.summary;
    writeRepoFile('docs/contracts/platform-v1.openapi.json', JSON.stringify(modifiedSession));
    const ok = verifyBaseCompatibility(baseWithCatalog, repo);
    assert.ok(ok.exempted.includes('get /api/apollo/v1/catalog/zones (listCatalogZones)'));
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});
