# ADR-0020: Generación API aislada y excepciones legales acotadas

- Estado: Aceptado
- Fecha: 2026-10-07

## Decisión

`openapi-typescript` 7.13.0 y TypeScript 5.9.3 se instalan únicamente en el proyecto
privado `tools/api-contracts`. Su peer requiere TypeScript 5; no se fuerza con
`--legacy-peer-deps`, no se degrada TypeScript 7 del frontend y no se incorpora un
compilador al runtime. `openapi-fetch` 0.17.0 consume los tipos generados desde el
único contrato Apollo, con cookies de mismo origen, CSRF explícito y sin reintentos
automáticos. Estos avances no completan APOLLO-022 ni M1.

El propietario autorizó expresamente en esta conversación una excepción para
`argparse` 2.0.1, licencia Python-2.0, solo como dependencia tooling del generador.
Se conserva íntegro su LICENSE, no se modifica ni se incluye en el runtime.
Otras versiones, perfiles runtime o paquetes no reciben esta aprobación. Las
pruebas de política deben demostrar esos rechazos.

La conformidad de respuestas HTTP utiliza Ajv 8.20.0 y ajv-formats 3.0.1,
ambos MIT y exclusivamente tooling. Se valida JSON Schema 2020-12 sin coerción
ni descarte de campos; no se incorpora el validador al bundle del frontend.
Sus avisos originales, versiones e integridades se conservan en el mismo
inventario, sin solicitar nuevas excepciones de licencia.

## Avisos omitidos en paquetes publicados

- `change-case` 5.4.4: aviso MIT de Blake Embrey recuperado del gitHead publicado
  `8aaff31471c918d3eac2b40939c601bee37375dd`; manifest de esa revisión comprobado.
- `uri-js-replace` 1.0.1: su npm declara MIT pero omite LICENSE. El mantenedor
  añadió MIT No Attribution (MIT-0), copyright 2025 andreinwald, en
  `06b35553cf4707fc87bbd9740c23c153e7086562`. La comparación con gitHead npm
  `38927505b51a74b53444dc723be10e0d2e53823c` cambia solamente LICENSE, README
  y la lista de archivos empaquetados; `src` y `dist` no cambian. La resolución
  legal, ligada al SRI exacto, conserva por separado MIT declarado y MIT-0
  efectivo. Se aplica una excepción permisiva exacta de tooling, no global.

Los avisos se retienen por hash y con URL/commit de origen. Ninguno se inventa ni
se sustituye por el texto de otro paquete. La colección conserva su posibilidad
de fallar; estas decisiones no certifican una distribución comercial futura.

## Verificación requerida

Locks independientes, auditoría y firmas npm; colección de avisos, inventario/SBOM
sin hallazgos y pruebas negativas de excepciones y resolución por integridad.
Generación reproducible de tipos y documentación, compilación con el frontend
real, controles negativos de tipos y comparación con la base protegida. La
documentación local no carga recursos externos ni ejecuta solicitudes.
La normalización, revisión y CI quedaron verificadas en el head
`ede2c886ab051a5f3c9624b429535df7dbb2efeb`, integrado mediante PR #83 el
2026-10-07 (America/Santo_Domingo). La conformidad HTTP positiva/negativa y
de entradas aceptadas cubrió las 17 operaciones actuales, sin certificar rutas
futuras, el cierre de APOLLO-022 ni el M1 completo. La excepción de argparse
permanece limitada exactamente a la versión y uso tooling aprobados.

## Excepciones de dependencias de navegación e interfaz (2026-12-17)

El propietario aprobó expresamente el 2026-12-17 las siguientes excepciones acotadas
para dependencias transitivas del frontend bajo `apps/backoffice` (`ADR-0029`):

- `npm:isbot@5.2.6`, licencia `Unlicense`, ámbito `runtime`: dependencia transitiva
  de `@tanstack/react-router@1.171.0` utilizada únicamente en rutas de detección SSR.
  `Unlicense` se añade exclusivamente a `exceptionLicenses` en
  `scripts/legal/policy.mjs` (sin incluirse en `permissive`), y queda limitada a la
  versión exacta `5.2.6` en `config/licensing-policy.json`. Comprobado sobre el build
  de producción (`dist/assets/*.js` y `dist/licenses/dependencies.md`) que `isbot`
  queda eliminado por tree-shaking y no entra en el bundle cliente. Otras versiones,
  ámbitos o paquetes con `Unlicense` permanecen bloqueados.
- `npm:tslib@2.8.1`, licencia `0BSD`, ámbitos `tooling` y `runtime`: excepción aprobada
  por el propietario el 2026-12-17 por paquete y versión exacta (`npm:tslib@2.8.1`,
  `0BSD`) en los ámbitos `tooling` y `runtime`. Descripción técnica de los consumidores
  en el lock: en runtime por `@radix-ui/react-alert-dialog@1.2.6` ->
  `@radix-ui/react-dialog@1.3.6` -> `react-remove-scroll@2.7.2` (directamente y
  vía `react-remove-scroll-bar@2.3.9`, `react-style-singleton@2.2.3`,
  `use-callback-ref@1.3.3` y `use-sidecar@1.1.3`), y en ámbito `tooling` (`dev`)
  por `@emnapi/*`, `@tybys/wasm-util` y `recast`/`ast-types` en
  `apps/backoffice/package-lock.json`, además de `@tailwindcss/oxide-wasm32-wasi`
  (`4.1.12`/`4.3.0`) y `rxjs@7.8.2` en `apps/core/package-lock.json`. Al quedar
  acotada a la versión exacta `2.8.1` en `config/licensing-policy.json`, sigue cubierto
  tanto si convive con runtime como si queda únicamente en tooling. Sus avisos íntegros se
  retienen en `docs/licensing/` y `dist/licenses/dependencies.md`.

## Renovación de excepciones de `tooling` (2026-12-24)

El propietario aprobó el 2026-12-24 renovar, para las nuevas versiones exactas del
lock de `apps/backoffice`, las excepciones de `npm:caniuse-lite@1.0.30001835`
(`CC-BY-4.0`), `npm:minimatch@11.0.22` y
`npm:@isaacs/nonrecursive-glob-match@1.1.10` (ambas `BlueOak-1.0.0`). Se mantienen
el ámbito `tooling` y sus condiciones; no amplía el alcance.
