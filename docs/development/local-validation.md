# Validación local antes de publicar

Política vigente desde 2026-10-29: [ADR-0023](../decisions/0023-local-validation-without-hosted-ci.md). GitHub Actions está desactivado; GitHub conserva código, PR, versiones e issues. Las pruebas se ejecutan en el entorno de desarrollo antes de hacer push.

## Regla de publicación y evidencia

1. Revisar el diff e identificar todos los filtros aplicables. Ejecutarlos antes de publicar el incremento. Los cambios solo de documentación o infraestructura validan su comportamiento y referencias; no exigen repetir integración funcional inalterada, y tampoco la acreditan como ejecutada.
2. Corregir todo fallo aplicable. Si falta una herramienta, plataforma o integración necesaria, registrar el bloqueo y no publicar el incremento como validado.
3. Anotar revisión/base comprobadas, árbol/diff, fecha, OS/arquitectura, versiones, comandos y códigos de salida. Tras el commit, comprobar que su árbol corresponde a los archivos probados y registrar el SHA en la PR. Un cambio relevante posterior invalida la evidencia afectada.
4. Revisar secretos y datos personales antes de subir logs, capturas o informes. Usar fixtures sintéticos y bases/contenedores exclusivos.
5. Resolver conversaciones y revisar la evidencia antes de integrar en `main`. M1 y cada funcionalidad conservan su aceptación completa; una revisión documental no los cierra.

No se configura un hook ni otro servicio de CI que vuelva a ejecutar suites automáticamente. Esta es una obligación del flujo de trabajo y revisión, sin emitir estados remotos de éxito artificiales.

## Entorno

Usar Node de `.node-version`, PHP/Composer y composición Aureus aprobados, extensiones, Docker Linux, PostgreSQL 16 y navegador de los locks. Preparar los binarios y permisos siguiendo [entorno local](local-environment.md), [core](core-foundation.md) y [frontend](frontend-laboratory.md). No actualizar dependencias para eludir un fallo.

La suite de filesystem/descriptor se ejecuta en Windows y Linux y conserva sus resultados por separado. Un entorno Linux o una VPS ARM64 no acredita Windows. Las pruebas reales PHP/PostgreSQL/HTTP requieren el runtime correspondiente; sus ausencias no se marcan como éxito.

Los siguientes grupos conservan los controles funcionales de los workflows retirados. Durante el desarrollo se aplica el grupo afectado; para aceptar una entrega integrada y CP3 se ejecuta la combinación completa. Las pruebas que incorporen nuevas funcionalidades se agregan al grupo correspondiente.

## Base, documentación y portabilidad

Desde la raíz, y repitiendo la suite de filesystem en cada OS:

```powershell
git diff --check
git show --check --oneline --no-renames HEAD
node scripts/verify-planning-baseline.mjs
node scripts/verify-documentation-coherence.mjs
node --test tests/platform/*.test.mjs
node scripts/test-github-tracker-remote.mjs
node scripts/verify-github-tracker.mjs --require-published
node scripts/verify-github-tracker.mjs --verify-remote
```

La última comprobación requiere acceso de lectura al repositorio mediante `GITHUB_TOKEN` en el entorno, nunca en argumentos, archivos confirmados o logs. No hay token efímero de Actions; usar autenticación local aprobada y no copiarla a evidencias.

## Frontend y contratos

```powershell
npm --prefix tools/api-contracts ci --ignore-scripts
npm --prefix tools/api-contracts run check
npm --prefix tools/api-contracts test
npm --prefix tools/api-contracts audit
npm --prefix tools/api-contracts run compatible
npm --prefix apps/backoffice ci --ignore-scripts
npm --prefix apps/backoffice run verify
npm --prefix apps/backoffice test
npm --prefix apps/backoffice audit
node scripts/frontend-sbom.mjs --check
```

Para compatibilidad, fijar `APOLLO_CONTRACT_BASE` al SHA exacto de la base de la PR. Configurarlo solo en el proceso de verificación. No comparar únicamente contra el propio HEAD.

Preparar Chromium con la versión del lock. En Ubuntu/Debian local, desde `apps/backoffice`, `npx playwright install --with-deps chromium` instala sus dependencias; en Windows usar `npx playwright install chromium`. No ejecutar el antiguo aprovisionamiento APT restringido a GitHub ni cambiar variables para simular un runner.

Si la descarga del navegador falla, distingue el acceso al registro npm del
acceso a los binarios de Playwright: desde la misma sesión compara
`curl -I https://registry.npmjs.org/` con `curl -I -L <URL exacta del error>`
(usa `curl.exe` en Windows PowerShell; la URL actual empieza por
`https://cdn.playwright.dev/builds/`).
Un 403 del túnel proxy/CDN con el registro npm accesible indica una restricción
de red del entorno; solicita permitir el host de descarga y sus destinos de
redirección. Después de materializar `apps/backoffice` mediante su lock, vuelve
a ejecutar el comando de instalación de arriba para que Playwright descargue la
revisión fijada. No desactives TLS, no descargues Chromium por otra vía ni uses
un navegador del sistema como sustituto de la versión fijada.

```powershell
npm --prefix apps/backoffice run test:e2e
```

Conservar E2E, accesibilidad, navegación por teclado, responsive y revisión visual/consola/red exigidos por el flujo afectado. Un navegador alternativo no acredita silenciosamente la versión fijada.

## Core PHP, identidad, runtime y observabilidad

Desde la raíz. `php` debe apuntar al ejecutable aprobado y Docker a un motor local exclusivo de pruebas. Las pruebas de esta sección no utilizan una base o servicio de negocio existente.

```powershell
node scripts/setup-core.mjs
node scripts/verify-core.mjs integrity
node --test tests/core/*.test.mjs
node scripts/verify-core.mjs quality
node scripts/verify-core.mjs audit
node scripts/verify-symfony-security.mjs
node scripts/verify-runtime-bootstrap.mjs
node scripts/verify-database-binding.mjs
node scripts/verify-owner-policy-registry.mjs
node scripts/verify-core.mjs integration
node scripts/verify-core.mjs integrity
node scripts/verify-identity.mjs unit
node scripts/verify-identity.mjs quality
node scripts/verify-identity.mjs integration
node tests/identity/mfa-recovery-challenge-runtime.mjs
node scripts/verify-identity-maintenance.mjs unit
node scripts/verify-identity-maintenance.mjs quality
node scripts/verify-identity-maintenance.mjs integration
node scripts/verify-identity-maintenance.mjs runtime
node --test tests/observability/*.test.mjs
php tests/observability/diagnostics.php
php tests/observability/empty-red.php
php tests/observability/retention-write-failure.php
node scripts/verify-observability.mjs unit
node scripts/verify-observability.mjs quality
node scripts/verify-observability.mjs timeouts
node scripts/verify-observability.mjs integration
node scripts/verify-observability.mjs timeout-worker
node --test tests/identity/diagnostic-record.test.mjs
node scripts/verify-session-auth.mjs integration contracts
node --test tests/contracts/platform-inventory.test.mjs
node scripts/verify-lab.mjs unit
node scripts/verify-lab.mjs quality
node scripts/verify-lab.mjs integration
node scripts/verify-session-auth.mjs integration ui
node --test tests/platform/lifecycle/*.test.mjs
node scripts/verify-deployment-lifecycle.mjs
node scripts/verify-observability.mjs dedicated
```

Las integraciones necesitan `postgres:16`; verificar su disponibilidad y obtener la imagen explícitamente cuando falte. El antiguo `scripts/ci/acquire-postgres.mjs` está limitado a runners GitHub y no se invoca como preparación local. Si la adquisición falla, la integración queda bloqueada.

Estos controles incluyen builds, cachés reales, colas, contrato, migración y rollback; no basta arrancar una pantalla. Las ampliaciones M1 de ramas todavía no integradas conservan además sus suites propias de aislamiento, recuperación y backups al integrarse.

## Dependencias, procedencia y licencias

```powershell
node --test tests/legal/*.test.mjs
node scripts/verify-core.mjs integrity
node scripts/legal-inventory.mjs --verify-sources
```

La verificación de fuentes requiere core y herramientas frontend/contratos materializados con sus locks, y mantiene avisos, SBOM, allowlist y excepciones aprobadas. No se elimina ni flexibiliza ningún control legal o de seguridad por retirar Actions.

## Historial

Los resultados antiguos de GitHub Actions y los informes de M0 permanecen como evidencia histórica de aquellas revisiones. Desde ADR-0023, los cuatro contextos `planning-baseline`, `legal-inventory`, `frontend-lab` y `core-foundation` dejan de ser requisitos remotos; sus comprobaciones se conservan arriba como validación local.
