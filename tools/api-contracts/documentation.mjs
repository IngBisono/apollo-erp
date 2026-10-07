import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { checkReferences } from './verification.mjs';

const verbs = new Set(['get', 'post', 'patch', 'put', 'delete', 'options']);
const escape = value => String(value).replace(/[&<>"']/g, character =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const identifier = (section, name) => `${section}-${encodeURIComponent(name)}`;

export function renderDocumentation(document, styles) {
  checkReferences(document);
  assert.ok(!/@import|url\s*\(|<\/style/i.test(styles), 'Documentation styles must be self-contained');
  const ids = new Set();
  const operations = Object.entries(document.paths).flatMap(([path, item]) =>
    Object.entries(item).filter(([verb]) => verbs.has(verb)).map(([verb, operation]) => {
      assert.match(operation.operationId, /^[A-Za-z][A-Za-z0-9]*$/);
      assert.ok(!ids.has(operation.operationId), 'Documentation operation IDs must be unique');
      ids.add(operation.operationId);
      return { path, verb, operation, parameters: [...(item.parameters ?? []), ...(operation.parameters ?? [])] };
    }));
  assert.ok(operations.length, 'Documentation must contain operations');
  function references(value, found = new Set()) {
    if (value && typeof value === 'object') {
      if (value.$ref) found.add(value.$ref);
      for (const child of Object.values(value)) references(child, found);
    }
    return [...found].sort();
  }
  function block(title, value) {
    const links = references(value).map(reference => {
      const [, , section, name] = reference.split('/');
      return `<a href="#${escape(identifier(section, name))}">${escape(name)}</a>`;
    }).join(' · ');
    return `<details><summary>${escape(title)}</summary>${links ? `<p>Referencias: ${links}</p>` : ''}
<pre tabindex="0" aria-label="${escape(title)}: JSON" lang="en"><code>${escape(JSON.stringify(value, null, 2))}</code></pre></details>`;
  }
  const navigation = operations.map(({ path, verb, operation }) =>
    `<li><a href="#${operation.operationId}"><span class="api-method">${verb.toUpperCase()}</span> ${escape(path)}</a></li>`).join('\n');
  const content = operations.map(({ path, verb, operation, parameters }) => {
    const security = operation.security ?? document.security;
    return `<section class="api-operation" aria-labelledby="${operation.operationId}">
<h2 id="${operation.operationId}" tabindex="-1"><span class="api-method">${verb.toUpperCase()}</span> ${escape(path)}</h2>
<p><code>${operation.operationId}</code> · ${security?.length ? 'Sesión autenticada' : 'Sesión anónima permitida'}</p>
<p lang="en">${escape(operation.description ?? '')}</p>
${block('Autenticación', security ?? [])}
${parameters.length ? block('Parámetros y encabezados', parameters) : '<p class="muted">Sin parámetros declarados.</p>'}
${operation.requestBody ? block('Cuerpo de solicitud', operation.requestBody) : '<p class="muted">Sin cuerpo de solicitud declarado.</p>'}
${Object.entries(operation.responses).map(([status, response]) => block(`Respuesta ${status}`, response)).join('\n')}
</section>`;
  }).join('\n');
  const components = Object.entries(document.components).map(([section, items]) =>
    `<section aria-labelledby="components-${escape(section)}"><h3 id="components-${escape(section)}">${escape(section)}</h3>
${Object.entries(items).map(([name, value]) => `<div id="${escape(identifier(section, name))}" tabindex="-1">${block(name, value)}</div>`).join('\n')}</section>`).join('\n');
  const hash = createHash('sha256').update(styles).digest('base64');
  // No scripts, forms, "try it" requests, remote assets or persisted credentials.
  return `<!doctype html>
<!-- Generated from platform-v1.openapi.json. Do not edit. -->
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'sha256-${hash}'; base-uri 'none'; form-action 'none'">
<title>Apollo · Contrato API de plataforma</title><style>${styles}</style></head><body>
<a class="skip-link" href="#main">Saltar al contenido</a>
<header class="app-header"><span class="brand">APOLLO / Contratos</span><a href="/">Volver al laboratorio</a></header>
<main id="main" tabindex="-1"><p class="eyebrow">APOLLO-022 · Documentación local</p>
<h1>Contrato API de plataforma</h1><p>OpenAPI ${escape(document.openapi)} · Versión ${escape(document.info.version)}</p>
<p class="lab-notice">Borrador de plataforma interna. No completa M1 ni describe módulos de negocio pendientes. Esta página no ejecuta solicitudes ni solicita credenciales.</p>
<p lang="en">${escape(document.info.description)}</p>
<nav aria-label="Endpoints"><h2>Endpoints</h2><ul class="api-navigation">${navigation}</ul><a href="#components">Esquemas y componentes</a></nav>
${content}<section aria-labelledby="components"><h2 id="components" tabindex="-1">Esquemas y componentes</h2>${components}</section>
</main><footer>Generado desde el contrato del repositorio · Sin recursos externos</footer></body></html>\n`;
}
