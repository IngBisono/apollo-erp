# Third-party notices

El inventario completo inicial, textos conservados, revisiones y hallazgos están en
`docs/licensing/README.md`, `docs/licensing/inventory.json` y el SBOM asociado.
La composición del MVP excluye `aureuserp/nativephp-remote` y `nativephp/mobile` según
ADR-0018; ninguno forma parte del lock distribuible de esta entrega.

Apollo incorpora codigo de composicion propio que utiliza AureusERP como dependencia local. `scripts/setup-core.mjs` descarga el repositorio oficial en `apps/core` (ignorado por Git); no se redistribuye su arbol fuente dentro de este repositorio. El laboratorio React incorpora una primitiva adaptada de Atomic CRM y el Spinner de shadcn seleccionado mediante 21st. No se ha incorporado codigo de Voyant, Odoo, ERPNext, Krayin ni Bagisto.

## Frontend experimental

- Spinner de shadcn/ui, seleccionado mediante 21st: MIT, copyright (c) 2023 shadcn.
  Fuente fijada en `8f04138777c1b6996e709993362a7b0a12888ecf`; adaptación en
  `apps/backoffice/src/components/Spinner.tsx`, aviso íntegro en
  `apps/backoffice/public/licenses/shadcn-ui.txt`. Fuente original, cambios,
  dependencias y huellas se conservan en `docs/licensing/21st-spinner.md` y ledger/SBOM.

- Storybook y `@storybook/react-vite` 10.6.10: MIT, herramientas locales de desarrollo,
  sin incorporar su runtime al bundle de Apollo. Aviso de Storybook conservado
  desde el commit de publicación `faf4fd8abe2ca638c7a3693bca7b666f404e2bcf`.
  Procedencia, utilidades transitivas y alcance en `docs/development/design-catalog.md`;
  textos completos, fuentes fijadas e integridades en el inventario legal.

- Vite 8.4.1: MIT, tooling de Node. Su artefacto embebe `wasm-feature-detect` 1.10.1, Apache-2.0, de [GoogleChromeLabs/wasm-feature-detect](https://github.com/GoogleChromeLabs/wasm-feature-detect/tree/v1.10.1). El aviso completo conservado dentro de la licencia de Vite está en [`docs/licensing/texts/08e33b877348f46a921426e3defcc97d010e720a20e21ebf008ce5d655d1e7aa.txt`](docs/licensing/texts/08e33b877348f46a921426e3defcc97d010e720a20e21ebf008ce5d655d1e7aa.txt); el inventario/SBOM legal registra ambos componentes y el anfitrión.

- Atomic CRM `1c3155af107646c9a1d55ba4dcd284f69e2e8903`: MIT; copyright 2024-present, Francois Zaninotto, Marmelab. Adaptación de `src/components/ui/input.tsx` a `apps/backoffice/src/components/Input.tsx`.
- Texto íntegro en `apps/backoffice/public/licenses/atomic-crm.txt`; procedencia y modificaciones en `docs/audits/atomic-frontend.md`.
- React/ReactDOM: MIT. Lucide: ISC con avisos MIT de Feather para iconos derivados. El build conserva los textos en `dist/licenses/dependencies.md`.
- Dependencias de aplicación del shell de negocio (ADR-0029): `@tanstack/react-router` 1.171.0 (MIT), `@tanstack/react-query` 5.108.7 (MIT), `react-hook-form` 7.93.0 (MIT) y `@radix-ui/react-alert-dialog` 1.2.5 (MIT, aislado en `apps/backoffice/src/components/ConfirmDialog.tsx`). Las dependencias transitivas `isbot` 5.2.6 (`Unlicense`) y `tslib` 2.8.1 (`0BSD`) cuentan con excepciones aprobadas por el propietario el 2026-12-17 por paquete, versión exacta y ámbito en `config/licensing-policy.json`, conservando sus avisos e integridades en el inventario legal y SBOM. Descripción técnica en el lock: `isbot` llega solo por la entrada SSR de `@tanstack/react-router` (excluida del bundle cliente por tree-shaking), y `tslib` aparece en runtime bajo `@radix-ui/react-alert-dialog` 1.2.5 → `@radix-ui/react-dialog` 1.3.5 → `react-remove-scroll` 2.7.2 (`react-remove-scroll-bar`, `react-style-singleton`, `use-callback-ref`, `use-sidecar`) y en tooling `dev` bajo `@emnapi/*`/`@tybys/wasm-util`/`recast`/`ast-types` en `apps/backoffice` y `@tailwindcss/oxide-wasm32-wasi`/`rxjs` en `apps/core`.
- Cliente API `openapi-fetch` 0.17.0: MIT, copyright 2023 Drew Powers; dependencia runtime fijada en el lock. Tipos propios generados desde el contrato Apollo con `openapi-typescript` 7.13.0 (MIT, copyright 2020 Drew Powers), herramienta aislada en `tools/api-contracts`, sin modificar código upstream. Su compilador TypeScript 5.9.3 (Apache-2.0) no sustituye TypeScript 7 del frontend ni se distribuye como runtime. Textos completos e integridades en el inventario legal.
- ADR-0020 registra la excepción autorizada para argparse 2.0.1/Python-2.0 exclusivamente tooling y los avisos fijados de change-case y uri-js-replace. Este último conserva MIT declarado y MIT-0 efectivo según el aviso del mantenedor, con resolución ligada al SRI; no se aprueba otra versión o uso runtime.
- Ajv 8.20.0 y ajv-formats 3.0.1: MIT; validación de contratos solo durante pruebas en `tools/api-contracts`, no en el runtime ni en el bundle del frontend. Avisos completos del paquete publicado, integridades y dependencias transitivas en el inventario legal.
- Versiones/integridad de dependencias en `apps/backoffice/package-lock.json`; SBOM generado en `docs/audits/backoffice-sbom.cdx.json`.
- Herramientas MPL sin modificar: axe y lightningcss, incluidos binarios opcionales; exclusivamente QA/build, no empaquetadas en el frontend. Revisión y límites de distribución en la auditoría de Atomic.
- No se importa el lock ni la aplicación completa de Atomic CRM. No se certifica aún el cumplimiento de una distribución comercial de Apollo.

## AureusERP

- Fuente: https://github.com/aureuserp/aureuserp
- Revision: `070cacc4ec39939ac3ddbf3f62cbad8bbd0000a9`.
- Licencia raiz: MIT; copyright 2010–2025, Webkul Software.
- Aviso conservado: `apps/core/LICENSE` tras instalar.
- Modificación autorizada: `patches/aureuserp/070cacc4-apollo-composition.patch`. Fija CommonMark 2.12.1 (BSD-3-Clause), Livewire v4.4.14 (MIT), `egulias/email-validator` 4.0.7 (MIT), `nette/utils` v4.1.7 (BSD-3-Clause), `kirschbaum-development/eloquent-power-joins` 4.4.1 (MIT), Carbon 3.17.0 (MIT), OpenSpout v4.33.2 (MIT) y Excel 3.1.70, excluye las dependencias móviles y desregistra Barcode para el MVP. ADR-0019 documenta la corrección MFA de Filament y ADR-0022 y ADR-0024 registran remediaciones anteriores de Composer. [ADR-0026](docs/decisions/0026-filament-security-remediation.md) fija los doce paquetes Filament en v5.12.1. El addendum del 2026-12-10 de [ADR-0028](docs/decisions/0028-laravel-framework-security-remediation.md) fija Laravel v13.46.0, Boost v2.9.0 y MCP v1.2.1. El [inventario](docs/licensing/inventory.json) registra sus distribuciones y avisos MIT.
- El addendum del 2026-12-13 de [ADR-0028](docs/decisions/0028-laravel-framework-security-remediation.md) fija `laravel/pint` v1.32.3 (desarrollo) y `masterminds/html5` 2.15.1 (ejecución). El [inventario](docs/licensing/inventory.json) registra sus distribuciones y avisos MIT.
- El addendum del 2026-12-16 de [ADR-0028](docs/decisions/0028-laravel-framework-security-remediation.md) fija estas dependencias de ejecución. El [inventario](docs/licensing/inventory.json) y el [SBOM](docs/licensing/apollo-m0-sbom.cdx.json) registran la procedencia y los avisos de las versiones publicadas.

  | Paquete | Versión | Licencia elegida |
  | --- | --- | --- |
  | `guzzlehttp/guzzle` | `7.19.1` | MIT |
  | `guzzlehttp/psr7` | `2.13.8` | MIT |
  | `nette/php-generator` | `v4.2.7` | BSD-3-Clause |
  | `symfony/error-handler` | `v7.4.27` | MIT |
  | `symfony/html-sanitizer` | `v7.4.27` | MIT |
  | `symfony/http-foundation` | `v7.4.27` | MIT |
  | `symfony/http-kernel` | `v7.4.27` | MIT |
  | `symfony/mailer` | `v7.4.27` | MIT |
  | `symfony/mime` | `v7.4.27` | MIT |
  | `symfony/routing` | `v7.4.27` | MIT |
  | `vlucas/phpdotenv` | `v5.8.1` | BSD-3-Clause |

- Procedencia y adopcion: `docs/audits/aureus-adoption.md`; no se copian fragmentos upstream a los modulos propios.

## Dependencias que requieren seguimiento de cumplimiento

### Adaptador Linux de custodia

El código de `modules/Apollo/Platform/native/custody-linux/adapter.c` es propio
de Apollo bajo ADR-0013 y usa las definiciones públicas UAPI de Linux. Se
compila con GCC y los headers de Ubuntu 24.04. El ELF usa enlace dinámico con
`libc.so.6`; glibc queda en el host y puede actualizarse o reemplazarse por una
versión compatible. El paquete distribuye el binario y la evidencia de build.
El SBOM registra los requisitos de host y el mínimo de glibc que exige el ELF.

- glibc, LGPL-2.1-or-later para la biblioteca enlazada. [Código y licencia](https://www.gnu.org/software/libc/).
- UAPI de Linux, interfaz de syscalls. [Cabeceras y Linux-syscall-note](https://github.com/torvalds/linux/blob/master/LICENSES/exceptions/Linux-syscall-note) · [Contrato de openat2](https://man7.org/linux/man-pages/man2/openat2.2.html).
- systemd y sudo, herramientas del host. [systemd](https://systemd.io/) · [sudo](https://www.sudo.ws/).


El lock de esta entrega contiene 163 dependencias runtime y 47 de desarrollo. Sus fuentes, versiones y licencias declaradas permanecen en `apps/core/composer.lock`; los textos de licencia permanecen en `vendor`. Esta lista no reemplaza el SBOM y la verificación legal automatizada de APOLLO-015, obligatorios antes de distribución.

| Dependencia runtime | Version | Licencia declarada |
| --- | --- | --- |
| dompdf/dompdf | v3.1.6 | LGPL-2.1 |
| dompdf/php-font-lib | 1.0.2 | LGPL-2.1-or-later |
| dompdf/php-svg-lib | 1.0.2 | LGPL-3.0-or-later |
| ezyang/htmlpurifier | v4.19.0 | LGPL-2.1-or-later |
| khaled.alshamaa/ar-php | v7.0.0 | LGPL-3.0 |
| milon/barcode | v13.1 | LGPL-3.0 |

Estas bibliotecas no se modifican en esta entrega. Conservar avisos, fuentes y mecanismos de reemplazo aplicables al empaquetado final; no emitir una certificacion de cumplimiento para una distribucion que aun no existe.

`nette/php-generator`, `nette/schema` y `nette/utils` declaran BSD-3-Clause y GPL como alternativas. Sus archivos `license.md` permiten elegir BSD; Apollo registra la opcion BSD-3-Clause, sin tratar la mera presencia del texto GPL como una dependencia obligatoriamente GPL. APOLLO-015 debe preservar esa distincion y comprobar los avisos de cada paquete.

Las evaluaciones tecnicas de proyectos externos no equivalen a incorporacion o redistribucion. Cuando se incorpore una dependencia o fragmento, este archivo y el SBOM deberan registrar como minimo nombre, version o commit, fuente, licencia SPDX, archivos modificados, avisos conservados y obligaciones de entrega de fuente o reemplazo/re-enlace.

La politica aprobada esta en `docs/decisions/0004-licensing-and-provenance.md`. Las licencias permisivas son preferidas; LGPL y MPL solo se admiten bajo revision de cumplimiento por dependencia o archivo.
