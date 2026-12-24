# Spike S3: Krayin CRM frente a CRM esencial propio — APOLLO-068

Fecha: 2026-12-24. Referencias: `#184`, [ADR-0029 §5](../decisions/0029-sustituir-codigo-a-medida-por-servicios-de-terceros.md), [ADR-0030](../decisions/0030-mvp-en-dos-tramos-y-gobernanza-ligera.md), [spike S1 Keycloak](keycloak-spike-2026-12.md), [modelo comercial](../product/commercial-crm-operating-model.md). Código analizado (no confiable, sin ejecutar scripts): `krayin/laravel-crm` en commit `d8f56150214ac5f89f3f6f5fc10e9254e84ec567` (rama `2.2.x`, `CHANGELOG.md:5` marcado `v2.2.9 (Upcoming)`), clonado fuera del proyecto en `%LOCALAPPDATA%\Temp\krayin-spike`.

## Recomendación

**No adoptar Krayin CRM; construir el CRM esencial del Tramo 2 sobre `Identity`, `Parties` y `apps/backoffice` con patrones de UI de Atomic CRM (regla aprobada en ADR-0029 §5).** No se escribe código ni se decide por el propietario: esta nota entrega los hechos para cerrar `#184`.

Motivo principal: en lectura de código Krayin incumple el modelo de membresías y sucursal de Apollo, exige MySQL/MariaDB y rompe en PostgreSQL con SQL nativo, arrastra dependencias directas GPL-2.0 incompatibles con ADR-0013, duplica personas, organizaciones y productos de `Parties` y `Catalog`, añade una segunda interfaz en Vue 3 y obliga a reabrir Keycloak (aplazado el 2026-12-17 en ADR-0029).

**Desviación de Fase 2 (instalación desechable):** `#184` pedía instalación en contenedores, pero la Fase 1 arrojó múltiples bloqueantes concluyentes en el código; conforme al encargo, no se ejecutó la instalación ni se consumió tiempo en levantar una instancia cuyo resultado ya estaba resuelto.

## Hechos comprobados en Krayin (`d8f5615`)

| Criterio | Resultado | Prueba observada (archivo y línea o URL oficial) |
| --- | --- | --- |
| **Licencias PHP y JS** | **No cumple** | Núcleo y `packages/Webkul/*` son `MIT` (`LICENSE:1`, `packages/Webkul/*/composer.json`), pero `composer.json`/`composer.lock` exige de forma directa `mpdf/mpdf@v8.3.1` (`GPL-2.0-only`), `enshrined/svg-sanitize@1.1.1` (`GPL-2.0-or-later`), `khaled.alshamaa/ar-php@v7.0.0` (`LGPL-3.0`), `smalot/pdfparser@v2.13.1` (`LGPL-3.0`), más transitivos `LGPL`/`GPL` (`dompdf/*`, `ezyang/htmlpurifier`, `nette/*`) y `prettus/laravel-validation@1.8.0` sin licencia. En JS (`packages/Webkul/Admin/package-lock.json`), directas `MIT`/`Apache-2.0`/`BSD-2-Clause` salvo `dompurify@3.4.17` (`MPL-2.0 OR Apache-2.0`) y transitivos `caniuse-lite` (`CC-BY-4.0`) y `tweetnacl` (`Unlicense`). |
| **Stack y base de datos** | **No cumple** | Requiere PHP `^8.3` y Laravel `^12.0` (`composer.json:10,16`) frente a Laravel `^13.0` en Apollo (`apps/core/composer.json:21`). `.env.example:17-29` solo declara `mysql` y `mariadb` (`CACHE_DRIVER=file`, `QUEUE_CONNECTION=sync`); `README.md:84-85` pide MySQL 8.0.32+ o MariaDB 11.4+. El código usa SQL propio de MySQL incompatible con PostgreSQL: `IF(..., "done", "")` (`ActivityRepository.php:120`), `DATEDIFF(NOW(), ...)` (`LeadDataGrid.php:75,129`), `GROUP_CONCAT` (`UserDataGrid.php:35`) y `MONTH`/`DAYOFYEAR`/`DATE_FORMAT`/`YEAR` (`AbstractReporting.php:217-252`, `Lead.php:457-461`). |
| **Membresías, sucursal, capacidades y revocación** | **No cumple** | Cada usuario tiene un único `role_id` (`2021_03_12_074857_create_users_table.php:23`, `User.php:73-76`) con permisos JSON planos (`2021_03_12_074597_create_roles_table.php:21-22`) y `view_permission` (`global`, `group`, `individual`, `2021_06_07_162808_add_lead_view_permission_column_in_users_table.php:17`) filtrado solo por `user_id` (`Bouncer.php:73-96`). No modela múltiples membresías por usuario, `operator_id`, alcance por sucursal, vigencia ni soporte temporal (`Identity/src/Domain/Membership.php:12-36`, `WorkProfile.php:34-52`). Revoca sesión web en la siguiente petición si `users.status=0` (`Middleware/Bouncer.php:27-41`), aunque `User` expone tokens Sanctum (`User.php:12`). |
| **Conexión a Keycloak (lectura)** | **No cumple sin parches** | Acoplado al guard `session` `'user'` y proveedor Eloquent `User` (`config/auth.php:18,38,56-59`, `SessionController.php:49`, `Bouncer.php:20,38,50`). No incluye OIDC, enlace `(issuer, sub)` ni back-channel logout; integrarlo exigiría replicar S1 (`567–728,5 MiB` RAM por operador), reescribir el login y contradecir el aplazamiento de Keycloak (ADR-0029). |
| **Frontera de datos (`Parties` y `Catalog`)** | **No cumple** | Define tablas propias `organizations` (`2021_04_09_051326_create_organizations_table.php:15-21`), `persons` (`2021_04_09_065617_create_persons_table.php:15-23`) y `products` (`2021_04_09_065617_create_products_table.php:15-23`). Duplicaría agencias/contactos (`apollo_parties_profiles` en `Parties`) y servicios (`Catalog`), incumpliendo `AGENTS.md`. |
| **Idempotencia, revisión y auditoría** | **No cumple** | Búsqueda completa en `packages/Webkul` con 0 coincidencias de `operation_id`, idempotencia, bloqueo optimista por `revision` o bitácora append-only; aplica CRUD directo (`LeadController.php:176-210,275-309`, `PersonController.php:105-127`), frente a `Parties::apply()` (`Parties.php:66-99`) y los triggers `apollo_parties_reject_removal` (`2026_12_17_000001_create_apollo_parties.php:61-68`). |
| **UI, español y accesibilidad** | **Parcial / segunda app** | Usa Blade, Vue `^3.4.21` y Tailwind `^3.3.2` (`packages/Webkul/Admin/package.json`), separada del backoffice React (`apps/backoffice`). Tiene traducción `es/app.php` extensa (2.538 líneas frente a 2.545 en `en/app.php`, vocabulario genérico), pero solo 5 atributos `aria-` en toda la carpeta `Admin/src/Resources/views`. |
| **Mantenimiento y seguridad** | **Riesgo alto** | Rama `2.2.x` activa con 8 versiones en 2026 (`CHANGELOG.md:5-50`) y múltiples avisos recientes en `2.2.x`: `CVE-2026-38526` (`SECURITY.md:72`), `CVE-2026-38528`, `CVE-2026-38529`, `CVE-2026-158775`, `CVE-2026-156923` y `CVE-2026-155223` (`https://github.com/krayin/laravel-crm/security/advisories`). Editar paquetes internos (`"type": "path"` en `composer.json:87-95`) crea un fork costoso al aplicar parches de seguridad. |

## Comparativa de estimación (estimaciones, no hechos comprobados)

Los incrementos se miden en PRs del tamaño habitual del Tramo 1 en Apollo (dominio + pruebas en un módulo y vistas en `apps/backoffice`).

| Opción | PRs estimadas | Qué reutiliza | Supuestos clave |
| --- | --- | --- | --- |
| **CRM propio en Apollo (patrones Atomic CRM)** | **5–6 PRs** | `Identity` (membresías, sucursal y perfil `Sales` con `SalesView`/`SalesWrite` ya en `WorkProfile.php:45-46`), `Parties` (agencias/contactos sin duplicar), `Platform` (PostgreSQL, `operation_id`, `revision`, auditoría), OpenAPI y shell React `apps/backoffice`. | Alcance estricto del Tramo 2 en ADR-0030 (leads, cuentas, contactos y actividades básicas); Keycloak sigue aplazado. Reparto orientativo: (1) dominio y migración CRM, (2) API HTTP, OpenAPI y aislamiento, (3-4) pantallas React de bandeja, cuentas, ficha y actividades, (5-6) E2E Playwright y WCAG 2.2 AA. |
| **Adoptar y adaptar Krayin** | **10–14 PRs** + operación continua | CRUD base de leads, etapas, actividades y campos dinámicos de `packages/Webkul`. | Incluye operar MySQL/MariaDB o portar SQL de DataGrids/reportes a PostgreSQL, sustituir dependencias GPL-2.0 (`mpdf`, `svg-sanitize`), sincronizar `Parties`/`Catalog` sin violar fronteras, levantar Keycloak (`3–4 PRs` según S1) y reemplazar guard/permisos/sesiones manteniendo dos runtimes Laravel (`12` y `13`) y dos UI (`Vue` y `React`). |

## Qué no se comprobó

- Instalación en vivo, consumo real de RAM ni rendimiento de Krayin bajo carga (omitida la Fase 2 por bloqueantes concluyentes de Fase 1).
- Código interno de `Email`, `GoogleContact`, `WebForm` o `Quote`, excluidos del alcance esencial del Tramo 2 en ADR-0030.
- Auditoría de componentes concretos de Atomic CRM (se evaluarán al diseñar las PRs del Tramo 2).

## Qué debe decidir el propietario

1. Confirmar el descarte de `krayin/laravel-crm` según la regla de ADR-0029 §5 y aprobar que el Tramo 2 construya el CRM esencial propio sobre `Identity`, `Parties` y `apps/backoffice`, manteniendo Keycloak aplazado.
2. Confirmar el cierre de `#184` aceptando la omisión documentada de la Fase 2 (instalación desechable).
