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
documentación local no carga recursos externos ni ejecuta solicitudes. Quedan
pendientes normalización, revisión e integración en CI antes de cerrar
APOLLO-022. La conformidad de respuestas HTTP positivas/negativas de las 17
operaciones actuales pasó localmente el 2026-10-07; no certifica rutas futuras.
