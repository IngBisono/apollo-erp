import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { renderDocumentation } from '../documentation.mjs';

const document = JSON.parse(readFileSync(new URL('../../../docs/contracts/platform-v1.openapi.json', import.meta.url), 'utf8'));
const styles = ':root { color: black; }';

test('documentation contains every actual operation and resolves every internal link', () => {
  const html = renderDocumentation(document, styles);
  const ids = new Set([...html.matchAll(/ id="([^"]+)"/g)].map(match => match[1]));
  for (const match of html.matchAll(/href="#([^"]+)"/g)) assert.ok(ids.has(match[1]), `Missing anchor ${match[1]}`);
  for (const item of Object.values(document.paths)) for (const operation of Object.values(item)) {
    if (operation.operationId) assert.ok(ids.has(operation.operationId));
  }
  assert.match(html, /<html lang="es">/);
  assert.match(html, /no ejecuta solicitudes/);
  assert.ok(!/<script|<iframe|<form|<(?:img|link)\b|href="https?:/i.test(html));
  assert.ok(html.includes(`style-src 'sha256-${createHash('sha256').update(styles).digest('base64')}'`));
});

test('contract content is escaped rather than interpreted as HTML or executable links', () => {
  const hostile = structuredClone(document);
  hostile.info.description = '</p><script>private()</script><img src="https://external.invalid">';
  const html = renderDocumentation(hostile, styles);
  assert.ok(!/<script|<img/.test(html));
  assert.ok(html.includes('&lt;script&gt;private()&lt;/script&gt;'));
  for (const css of ['@import "https://external.invalid";', 'a{background:url(https://external.invalid)}', '</style><script>bad()</script>']) {
    assert.throws(() => renderDocumentation(document, css), /self-contained/);
  }
});

test('documentation rejects missing schemas, invalid or duplicated operation IDs', () => {
  for (const id of ['bad" onclick="bad()', 'getSession']) {
    const invalid = structuredClone(document);
    invalid.paths['/api/apollo/v1/session/login'].post.operationId = id;
    assert.throws(() => renderDocumentation(invalid, styles));
  }
  const invalid = structuredClone(document);
  delete invalid.components.schemas.SessionResponse;
  assert.throws(() => renderDocumentation(invalid, styles), /Unresolved reference/);
});
