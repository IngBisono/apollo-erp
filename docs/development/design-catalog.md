# Catálogo local de componentes

Incremento de APOLLO-023 sobre los temas de PR #130. Reutiliza tokens, React y
Lucide existentes. No cambia contratos HTTP, permisos ni lógica de reservas.

## Componentes compartidos

- `Button`: botón nativo, tipo `button` por defecto y `submit` explícito. El
  estado pendiente conserva un nombre visible y desactiva la interacción; sigue
  respetando el estado de un `fieldset`. No sustituye los bloqueos/idempotencia
  del caso de uso ni ejecuta solicitudes por sí mismo.
- `FormField`: etiqueta asociada, Input existente de Atomic y ayuda/error
  vinculados mediante `aria-describedby`. Conserva restricciones nativas,
  autocompletado, identificadores explícitos y descripciones externas.
- `StatePanel`: carga, vacío y error con texto e iconos de la misma familia.
  Anuncia estado/error y ofrece reintento cuando existe una acción explícita.
- Patrones de negocio (U1): `DataTable` (carga/vacío/error/paginación), `FilterBar`
  (filtros sincronizados con URL), `useServerValidatedForm` + `FormErrorSummary`
  (errores 422 junto al campo con React Hook Form), `RevisionConflictBanner`
  (conflicto 409 sin perder lo escrito) y `ConfirmDialog` (diálogo accesible aislado
  sobre `@radix-ui/react-alert-dialog`), con historias en Storybook.

El laboratorio de zonas usa campo, botón y estados compartidos. La entrada de
credenciales para configurar MFA usa campo/botón; conserva nombres, atributos,
limpieza de contraseña y el envío del formulario existentes. El resto de los
formularios no se migra automáticamente.

## Ejecutar y verificar

Con el Node fijado por el repositorio y `npm ci --ignore-scripts` en
`apps/backoffice` y `tools/api-contracts`, desde la carpeta del backoffice:

```text
npm run storybook
npm run build:storybook
```

El servidor de desarrollo escucha en `127.0.0.1:6006`; el build se guarda en
`.storybook-static`, ignorado por Git. Configuración Vite propia: no carga el
plugin/backend del laboratorio ni proxy de API. No contiene cuentas, credenciales
o datos reales y no está integrado como ruta de producción. Los ejemplos de
reintento cambian únicamente su estado visual.

El wrapper fija `STORYBOOK_DISABLE_TELEMETRY` **antes** del arranque: desactivar
solo la configuración no evita el evento temprano de Storybook. También elimina
la variable de habilitación de crash reports y los desactiva en configuración.
No se añaden servicios de publicación, Chromatic, fuentes web o cuentas externas.

Las historias usan los mismos tokens/estilos que la aplicación y ofrecen Claro y
Oscuro. Desde la raíz, los controles reproducibles son:

```text
npm --prefix apps/backoffice test
node scripts/verify-design-catalog.mjs quality
node scripts/verify-design-catalog.mjs browser
node scripts/verify-design-catalog.mjs legal
```

El navegador prueba el manager real y las trece historias compiladas, ambos temas,
320/768/1024/1440 px, axe AA, desbordamiento, teclado, descripciones de errores,
acciones pendientes, consola y solicitudes externas. Después ejecuta el recorrido
E2E existente de la aplicación. Las capturas quedan en `test-results-catalog` y
`test-results`, respectivamente, ignoradas por Git y separadas para que una suite
no elimine la evidencia de la otra. Esto no certifica pantallas todavía no
integradas ni cierre de M1.

## Procedencia y licencias

Los tres componentes son código propio de Apollo. `FormField` consume la adaptación
Atomic existente sin modificarla. Se conservan sus avisos y las fuentes del sistema
no se redistribuyen. Storybook y `@storybook/react-vite` 10.6.10 son herramientas de
desarrollo MIT fijadas en el lock, separadas del bundle de producción.

El ledger incluye el grafo completo de herramientas. Los paquetes que omiten
avisos se contrastan con su distribución canónica de la misma versión o con el
commit de publicación fijado en `config/legal-source-pins.json`: Storybook,
oxc-resolver, napi-rs y vite-plugin-react-docgen-typescript. Los bindings OXC
conservan el aviso del padre de la misma versión. No se inventa un copyright ni
se concede una excepción por ausencia de aviso.

Las nuevas versiones de utilidades BlueOak y datos de compatibilidad CC-BY tienen
revisiones exactas limitadas a tooling, con textos/atribución conservados. No amplían
la allowlist general ni autorizan su uso runtime. Inventario, avisos y ambos SBOM
se regeneran desde locks y evidencia; la aceptación de una distribución comercial
sigue siendo un control posterior.

El control de calidad verifica también tipos y HTML generados del contrato: esa
página incorpora estilos compartidos y debe regenerarse al cambiarlos, manteniendo
su CSP calculada. No modifica el contrato ni permite scripts o red en la página.

La auditoría del 26 de octubre detectó avisos nuevos de Undici en la dependencia
de pruebas jsdom. Se actualizó únicamente su resolución transitiva de 8.11.2 a
8.12.3 en el candidato anterior. Al integrar ADR-0023 se conserva la versión
fijada en `main` y se repiten la auditoría, los controles legales, el build y las pruebas.

El [Spinner de shadcn seleccionado mediante 21st](../licensing/21st-spinner.md)
tiene fuente/licencia fijadas y adaptación sin dependencias runtime nuevas.
Las historias incluyen uso independiente/decorativo y pruebas de reducción de
movimiento; botones y paneles de carga comparten el componente. La aceptación de
todas las pantallas integradas y la revisión con los filtros locales de ADR-0023 siguen siendo necesarios
para cerrar #12. No se difieren esos requisitos por publicar este catálogo.

El [recorrido de apariencia de Identidad](identity-appearance.md) verifica las
pantallas presentes con PostgreSQL/HTTP reales, ambos temas y cuatro tamaños;
documenta por separado las pantallas pendientes de integrar.

Fuentes: [React/Vite en Storybook](https://storybook.js.org/docs/get-started/frameworks/react-vite),
[telemetría](https://storybook.js.org/docs/configure/telemetry),
[MIT de la revisión fijada](https://github.com/storybookjs/storybook/blob/faf4fd8abe2ca638c7a3693bca7b666f404e2bcf/LICENSE),
[Blue Oak 1.0.0](https://blueoakcouncil.org/license/1.0.0),
[datos caniuse-lite](https://github.com/browserslist/caniuse-lite/blob/main/LICENSE).
Avisos de Undici: [SRI](https://github.com/advisories/GHSA-f72v-6w45-q472),
[EventSource](https://github.com/advisories/GHSA-4qv8-2p9j-2685),
[content-encodings](https://github.com/advisories/GHSA-xjj6-f33q-929c).

La remediación inicial conservó Storybook 10.6.3. Para cerrar GHSA-3g3m-2fjr-6pw4 (glob ≤ 14.0.1) y GHSA-g3hv-75wg-m249 (minimatch < 11.0.1), `apps/backoffice/package.json` fija con un `override` acotado a `@joshwooding/vite-plugin-react-docgen-typescript` la versión `glob@14.0.6`, que resuelve `minimatch@11`. npm solo proponía rebajar Storybook a 8.5.3. Los paquetes conservan la licencia BlueOak-1.0.0, y el lock, el SBOM y el inventario se regeneraron sin otras subidas. Fuentes: [aviso glob](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4), [aviso minimatch](https://github.com/advisories/GHSA-g3hv-75wg-m249). El 1 de diciembre de 2026 el override pasó a `glob@14.0.6` para cerrar [GHSA-qxr8-q827-836c](https://github.com/advisories/GHSA-qxr8-q827-836c). El 5 de diciembre de 2026 el lock resolvió `minimatch@11.0.10` (sin cambiar el override) para cerrar [GHSA-3924-r96c-gp9w](https://github.com/advisories/GHSA-3924-r96c-gp9w). El 16 de diciembre de 2026 se resolvió `semver@7.8.6` en el lock de Storybook para cerrar [GHSA-rfgr-cjwv-66j6](https://github.com/advisories/GHSA-rfgr-cjwv-66j6). El 29 de diciembre de 2026 el lock resolvió `minimatch@11.0.25`, con `brace-expansion@5.1.6` y `@isaacs/nonrecursive-glob-match@1.1.14`, para cerrar [GHSA-p9q2-3w37-w9wr](https://github.com/advisories/GHSA-p9q2-3w37-w9wr).

El 31 de diciembre de 2026 el override exclusivo de docgen pasó a `glob@15.0.14`,
la primera versión sin los cuatro avisos de glob de esa fecha. Requiere
`minimatch@^11.0.26` y `path-scurry@^4.1.5` y deja de usar `minipass`.
El complemento 0.7.0 declara `glob@^13.0.1`. Su resolución de archivos con
`globSync` admite la versión fijada, aunque queda fuera del rango declarado.
El catálogo mantiene `reactDocgen: false`. Antes de activarlo hay que resolver
la incompatibilidad del complemento con la API de TypeScript 7 (`ts.sys`).
El lock también actualiza `ws` a 8.23.4.
