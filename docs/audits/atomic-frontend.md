# Atomic CRM: adopción selectiva y laboratorio de frontend

Fecha: 2026-10-04 · APOLLO-012 · entrega parcial, no cierre del issue #5.

## Decisión y evidencia de origen

Se inspeccionó el checkout oficial de `marmelab/atomic-crm` en el commit
`1c3155af107646c9a1d55ba4dcd284f69e2e8903`. Su `LICENSE.md` declara MIT y
copyright 2024-present, Francois Zaninotto, Marmelab. No se importa la aplicación
completa ni su manifiesto/lock de dependencias.

| Pieza inspeccionada en ese commit | Decisión para este corte | Motivo |
| --- | --- | --- |
| `src/components/ui/input.tsx` | Adaptación incorporada | Primitiva nativa, props tipadas y composición sencilla |
| `src/components/ui/button.tsx` | No incorporar todavía | Radix Slot, CVA y clases Tailwind innecesarios para botones nativos de este laboratorio |
| `src/components/admin/admin.tsx` | No incorporar | Contiene un píxel de telemetría y composición ra-core no requerida |
| `src/components/atomic-crm/root/CRM.tsx` | No incorporar | Otro píxel de telemetría; importa la composición completa del CRM |
| `src/components/atomic-crm/providers/supabase/dataProvider.ts` | No incorporar | Acceso Supabase/PostgREST incompatible con el límite HTTP de Apollo |

Los dos píxeles observados apuntan a `shadcn-admin-kit-telemetry.marmelab.com`
y `atomic-crm-telemetry.marmelab.com`. No se copian sus archivos, SDKs ni llamadas.
El adaptador Apollo no importa Supabase, ra-core ni un cliente de base de datos.

## Ledger del fragmento incorporado

- Origen: [input.tsx fijado](https://github.com/marmelab/atomic-crm/blob/1c3155af107646c9a1d55ba4dcd284f69e2e8903/src/components/ui/input.tsx).
- Destino: `apps/backoffice/src/components/Input.tsx`.
- Licencia: MIT, [texto upstream](https://github.com/marmelab/atomic-crm/blob/1c3155af107646c9a1d55ba4dcd284f69e2e8903/LICENSE.md).
- Aviso conservado: `apps/backoffice/public/licenses/atomic-crm.txt`, copiado al build.
- Modificaciones: exportación nombrada, importación de tipos; reemplazo de `cn`
  y utilidades Tailwind por una clase CSS propia con tokens semánticos. Se mantienen
  `data-slot`, atributo `type` y propagación de propiedades nativas.
- No se incorpora código de 21st.dev en este corte. Su evaluación por componente
  sigue en APOLLO-023; no se supone una licencia global del marketplace.

## Grafo nuevo y avisos

Se usa un manifiesto propio con versiones exactas, `npm ci --ignore-scripts` y
lock propio. React/ReactDOM y Lucide son dependencias de interfaz; Vite, TypeScript,
Biome, Vitest, Testing Library, jsdom y Playwright son herramientas de desarrollo.
No se descarga una fuente web ni se incorpora un servicio analítico.

`docs/audits/backoffice-sbom.cdx.json` es un SBOM CycloneDX 1.5 generado por npm
desde el lock. Incluye variantes opcionales para otros sistemas operativos: su
cantidad no representa el número instalado localmente ni los paquetes enviados
al navegador. `scripts/frontend-sbom.mjs --check` compara con el lock vigente.

El build genera `dist/licenses/dependencies.md` con los avisos del código
efectivamente empaquetado (incluye las atribuciones MIT de los iconos derivados
de Feather dentro de Lucide). No se redistribuye `node_modules`.

Revisión de alcance MPL: `@axe-core/playwright`, `axe-core`, `lightningcss` y sus
binarios de plataforma se usan sin modificación, exclusivamente en pruebas/build;
no se copian al código propietario ni al bundle de aplicación. Fuentes oficiales:
`dequelabs/axe-core-npm`, `dequelabs/axe-core` y `parcel-bundler/lightningcss`;
versiones, URLs de distribución e integridad están en lock/SBOM. Sus licencias
permanecen en los paquetes instalados. Si se distribuye el entorno de herramientas,
APOLLO-015 debe verificar también la entrega de avisos y fuentes aplicable.

El inventario incluye asimismo MIT-0 (herramientas csstools), BlueOak-1.0.0
(`lru-cache`) y CC0-1.0 (`mdn-data`), exclusivamente herramientas/datos de desarrollo.
Se registran explícitamente; no se amplía silenciosamente una allowlist ni se
certifica el cumplimiento legal de una distribución comercial. La validación
legal/automatizada integral de todos los módulos permanece en APOLLO-015.

## Verificación y límites

- Contrato y dobles: rechazo de respuestas inválidas, duplicados, campos desconocidos,
  edición obsoleta y páginas inválidas; restauración del estado sintético al reiniciar.
- Componentes: carga, vacío, error/reintento, creación, recuperación del foco,
  conservación del formulario ante fallo y ausencia de reenvío tras un fallo de refresco.
- Navegador Chromium sobre el build: creación/edición/recarga, teclado, revisión
  de consola, solicitudes externas y origen HTTP. El detector de solicitudes externas
  incluye un control positivo contra una URL sintética de telemetría.
- Capturas y axe en 320, 768, 1024 y 1440 px, tanto listado como formulario.
  Evidencia reproducible en `apps/backoffice/test-results/` (no versionada).
- CI Linux detectó desbordamiento de tabla a 320 px por diferencias de fuentes.
  Con el formulario abierto los botones de fila están deshabilitados: se añadió
  un contenedor de desplazamiento nombrado y enfocable. Una regresión fuerza
  ancho de tabla de 600 px y comprueba desplazamiento con flecha derecha y axe,
  independientemente de la fuente instalada. No se deshabilitó la regla de axe;
  la excepción puntual de lint documenta este uso necesario de `tabIndex`.
- No se ha probado con NVDA ni se certifica WCAG 2.2 AA completa. La prueba
  automatizada y el recorrido con teclado son evidencia parcial de accesibilidad.

La primera entrega de APOLLO-012 no demostraba persistencia ni outbox. La entrega
APOLLO-014 del 2026-10-05 añade ese recorrido con pruebas en PostgreSQL y API PHP;
véase `docs/development/persistent-laboratory.md`. No demuestra autenticación,
tenancy, auditoría de negocio, catálogo turístico real ni traducción completa.
Los issues permanecen abiertos hasta revisión e integración de las entregas.
