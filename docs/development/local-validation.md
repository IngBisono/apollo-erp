# Validación local y CI hospedado

GitHub Actions acredita la integración de la revisión exacta de la PR según [ADR-0025](../decisions/0025-hosted-ci-with-budget-controls.md). Antes del push, ejecutar desde la raíz los filtros rápidos y las pruebas unitarias del área tocada.

```powershell
git diff --check
node scripts/verify-planning-baseline.mjs
node scripts/verify-documentation-coherence.mjs
```

Registrar revisión/base, entorno, comandos y códigos de salida. Corregir los fallos aplicables y enlazar la ejecución de Actions en la PR. Usar fixtures sintéticos y verificar que los logs y capturas omitan secretos y datos personales. Las suites largas de PostgreSQL, navegador y ciclo de despliegue se ejecutan en Actions.

## Ejecución de CI y aceptación CP3

En una PR lista para revisión, `ci-required` consolida los jobs ejecutados y omitidos. Los cambios de documentación narrativa ejecutan solo la base Linux y la infraestructura de selección y agregación. Los contratos OpenAPI, el inventario de licencias y los SBOM bajo `docs/` activan sus suites porque son entradas de verificación. Los cambios de workflows, scripts de CI, composición o locks ejecutan toda la matriz. Los borradores fallan con «draft: CI no ejecutado» hasta que se marcan listos para revisión.

Para CP3, usar **Actions → CI → Run workflow**, elegir la rama con la revisión integrada que se quiere aceptar y marcar `full`. Con GitHub CLI, usar `gh workflow run ci.yml --ref <rama> -f full=true`. Verificar el SHA y el resultado individual de todos los jobs de la ejecución. En un dispatch, la compatibilidad de contratos toma como referencia el SHA de la rama predeterminada resuelto al hacer checkout. GitHub requiere que el workflow exista en la rama predeterminada para ofrecer el disparo manual. La primera PR de restauración ejecuta todos los jobs por tocar la infraestructura de CI. Sin `full`, el disparo manual ejecuta solo la base Linux y la infraestructura del workflow.

## PR de Dependabot

Dependabot no regenera el SBOM ni el inventario legal. Cuando su PR cambia `apps/backoffice/package-lock.json` o `tools/api-contracts/package-lock.json`, el job Legal falla de forma intencionada. El mantenedor revisa el cambio de dependencias, hace checkout de la rama del bot, prepara la composición Core aprobada y las dependencias bloqueadas siguiendo [Reproducir el inventario legal](../licensing/README.md#reproducir) (como mínimo `node scripts/setup-core.mjs` y `npm ci --ignore-scripts` en `apps/backoffice` y `tools/api-contracts`), ejecuta `node scripts/frontend-sbom.mjs`, `node scripts/legal/collect-evidence.mjs` y `node scripts/legal-inventory.mjs --write`, revisa el diff resultante y lo sube a esa rama. No se relajan las verificaciones de procedencia.

Las actualizaciones semver-major de npm están excluidas de las PR semanales (`ignore` en `.github/dependabot.yml`); una versión mayor se planifica como tarea propia con su revisión de compatibilidad. Si una vulnerabilidad exige una versión mayor, el `npm audit` del job `frontend` del CI la sigue detectando y se corrige como tarea propia.

## Entorno

Usar Node de `.node-version`, PHP/Composer y composición Aureus aprobados, extensiones, Docker Linux, PostgreSQL 16 y navegador de los locks. Preparar los binarios y permisos siguiendo [entorno local](local-environment.md), [core](core-foundation.md) y [frontend](frontend-laboratory.md). No actualizar dependencias para eludir un fallo.

La suite de filesystem/descriptor se ejecuta en Windows y Linux y conserva sus resultados por separado. Un entorno Linux o una VPS ARM64 no acredita Windows. Las pruebas reales PHP/PostgreSQL/HTTP requieren el runtime correspondiente; sus ausencias no se marcan como éxito.

Los siguientes grupos documentan los controles de `.github/workflows/ci.yml`. Se ejecutan en GitHub según el diff o en conjunto con `full=true`. Agregar las pruebas de nuevas funcionalidades al grupo correspondiente.

## Base, documentación y portabilidad

El job base Linux ejecuta estos controles. El job Windows ejecuta la suite de plataforma para rutas que afectan filesystem, descriptor, lanzador o políticas nativas, además de los cambios compartidos que activan todos los jobs.

Los dos jobs preparan PHP antes de ejecutar `tests/platform/*.test.mjs`.
La suite comprueba el contrato de directorios de `RuntimeBootstrap` y su
comparación de rutas sobre bytes UTF-8 inválidos. En Windows, pon `php.exe`
en `PATH` o configura `APOLLO_PHP` con su ruta. En Linux, el lector del
contrato usa `/usr/bin/php` y la prueba de rutas usa `APOLLO_PHP` o `php`.
Si falta el ejecutable, la sonda de directorios devuelve
`adoption_php_unavailable` y la de rutas informa el error de arranque de PHP.

Cuando el diff selecciona `owner_policy`, Windows prepara PHP y la composición Core, ejecuta `node scripts/verify-local-owner-policy.mjs unit` y `node scripts/verify-local-owner-policy.mjs host`, y comprueba la entrega privada con `node --test tests/identity/owner-recovery-windows-delivery.test.mjs`. El filtro cubre la política y la recuperación del propietario, incluidos sus contratos, autoridad MFA, ejecutor, entrega, adaptadores nativos, scripts y pruebas. Los cambios compartidos que activan todos los jobs y el despacho completo también activan estos pasos. La reserva con PHP es de 10–15 minutos de Windows (20–30 minutos Linux equivalentes) y se revisará con las primeras mediciones de recuperación en Actions. La suite de plataforma por sí sola suele tardar alrededor de un minuto.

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

La última comprobación usa el token efímero de Actions con `issues: read` mediante `GITHUB_TOKEN` en el entorno. Mantenerlo fuera de argumentos, archivos y logs.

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

El job `frontend` también construye Storybook (`npm --prefix apps/backoffice run build:storybook`) y ejecuta su suite de navegador (axe, teclado y responsive de las trece historias) tras `npm run test:e2e`; en local, `verify-design-catalog.mjs quality` y `browser` reproducen ese control.

Para compatibilidad, CI fija `APOLLO_CONTRACT_BASE` al SHA exacto de la base de la PR.

CI prepara APT con `scripts/ci/configure-apt.mjs` y ejecuta `npx playwright install --with-deps chromium` desde `apps/backoffice` con la versión del lock. El helper APT solo se ejecuta en GitHub.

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

El job Core ejecuta estos controles desde la raíz con el PHP aprobado, Docker del runner y bases sintéticas desechables.

## Custodia Linux

El job `custody` comparte el filtro de cambios de `core` y ejecuta sus propias
pruebas con el límite documentado en [ADR-0025](../decisions/0025-hosted-ci-with-budget-controls.md). Para el diario de custodia Linux, compilar con
`bash scripts/platform/build-custody-linux.sh "$out/release"` en un host
desechable. Ejecutar como root
`APOLLO_CUSTODY_BINARY="$out/release/apollo-custody-linux" node tests/isolation/units.mjs --custody-journal`.
El fixture requiere systemd 255 como PID 1, cgroup v2, sudo, PHP con PDO
PostgreSQL, dependencias PHP instaladas y PostgreSQL 16 con `initdb`. Crea
su propio clúster y sus cuentas de sistema. El checkout puede permanecer
bajo un directorio de inicio privado, ya que `ctl` usa una copia dentro del
fixture. El control comprueba la continuidad del recibo y del árbol tras
tres cortes, backup con activación pendiente, activación y sensibilidad
de los rechazos mediante mutaciones temporales en la copia.

El retiro aislado de checkpoints históricos se ejecuta como root en el
paso de custodia Linux con las dos variantes del adaptador, mediante
`APOLLO_CUSTODY_BINARY="$out/$release/apollo-custody-linux" APOLLO_CUSTODY_INJECTION="$injection" node --test tests/isolation/custody-retirement.test.mjs`
(`injection=1` solo con la variante `sanitized`).
La prueba crea cuentas reales y una copia de trabajo para el control. Comprueba
un escritor con un archivo abierto, un alias de nombre corto, variantes de
mayúsculas en todos los niveles del prefijo reservado, una colisión sin
reemplazo y la continuación tras el primer renombrado. Un envoltorio registra
las órdenes del protocolo del adaptador: un reintento sin nada que mover debe
sincronizar la cuarentena y cada padre recorrido, y la variante con inyección
mata al adaptador entre `renameat2` y los `fsync`. Requiere privilegios de
`mount`: las cuarentenas que son montajes `bind` de las raíces protegidas, o
de un directorio interior, se rechazan antes de listar nada. El job `custody`
recoge el tiempo de esta prueba por separado. La prueba integrada del diario con
PostgreSQL sigue en el paso de systemd.

La importación offline se ejecuta en el mismo job y con las dos variantes,
mediante `APOLLO_CUSTODY_BINARY="$out/$release/apollo-custody-linux" APOLLO_CUSTODY_INJECTION="$injection" node --test tests/isolation/custody-import.test.mjs`
(`injection=1` solo con la variante `sanitized`).
Comprueba el rechazo de escritores activos, alias históricos y equivalencias
Unicode en la búsqueda canónica de `checkpoints`, la privacidad de una copia
interrumpida y la durabilidad de la recuperación y confirmación del recibo.
La prueba `tests/isolation/custody-casefold.test.mjs` construye además un
fixture ext4 real con `casefold` y `chattr +F` para las guardas de directorio
intermedio y de hoja en retiro e importación cuando el kernel expone soporte
(`CONFIG_UNICODE`); donde falta soporte, la prueba se omite con motivo visible
en el informe TAP.
En el mismo entorno de systemd y PostgreSQL,
`APOLLO_CUSTODY_BINARY="$out/release/apollo-custody-linux" node tests/isolation/units.mjs --adoption-checkpoint`
verifica que la regeneración offline del checkpoint rechaza una release
modificada, un entorno inválido, LOGIN runtime y un vínculo ajeno.
El mismo laboratorio ejecuta `tests/isolation/units.mjs --managed-adoption` con
el ELF normal. El fixture comprueba los cercos en la entrada y entre etapas,
la conservación del marcador tras un rechazo y la reanudación bajo el lock.
La transición integrada mediante el punto de entrada de operador (`cli.mjs adopt`
y `cli.mjs rollback`) se ejecuta con ambos ELF mediante
`APOLLO_CUSTODY_BINARY="$out/$release/apollo-custody-linux" APOLLO_CUSTODY_INJECTION="$injection" node tests/isolation/units.mjs --adoption-cli`
(`injection=1` solo con la variante `sanitized`), ejercitando el recorrido real,
la reanudación idempotente en cada frontera (incluidos los puntos de inyección
nativos), el rechazo por deriva de release, entorno y vínculo SQL en el
checkpoint integrado, la generación protegida y verificación de las cinco cachés
de Laravel (`apps/apollo/cache-build.php`), y el rollback por etapa con su
diario durable (`adoption-rollback-<id>.json`), reanudación tras cortes sin
repetir borrados, reintento limpio con un nuevo identificador y controles
negativos.
El primer arranque integrado tras la adopción (con unidades systemd reales,
cuentas Linux `ctl` y `rt` y PostgreSQL 16) se valida con el ELF normal
mediante
`APOLLO_CUSTODY_BINARY="$out/apollo-custody-linux/apollo-custody-linux" node tests/isolation/units.mjs --adoption-first-start`
(`tests/isolation/custody-adoption-first-start.mjs`: salud/sesión HTTP pública,
trabajo en cola en el worker, rechazo `EACCES` sobre `custody_root` como `rt`,
privilegios mínimos de PostgreSQL, reutilización sin regenerar de `bootstrap-cache`
y reinicio de unidades).

El publicador offline se prueba con ambos ELF mediante
`APOLLO_CUSTODY_BINARY="$out/$release/apollo-custody-linux" APOLLO_CUSTODY_INJECTION="$injection" node --test tests/isolation/custody-adoption-caches.test.mjs`
(`injection=1` solo con la variante `sanitized`).
El fixture entrega cinco artefactos sintéticos con sus huellas, altera y retira
archivos, ocupa el destino e inyecta cortes antes y después de publicar. El
alcance del fixture termina en la publicación, con admisión todavía cerrada.

## Comandos de Core

```powershell
node scripts/setup-core.mjs
node scripts/verify-core.mjs integrity
node --test tests/core/*.test.mjs
node scripts/verify-core.mjs quality
node scripts/verify-core.mjs audit
node scripts/verify-symfony-security.mjs
node scripts/verify-runtime-bootstrap.mjs
node --test tests/platform/principals.test.mjs
node scripts/verify-database-binding.mjs
node scripts/verify-owner-policy-registry.mjs
node scripts/verify-local-owner-policy.mjs unit
node scripts/verify-local-owner-policy.mjs host
node scripts/verify-owner-delivery.mjs linux
node --test tests/identity/owner-recovery-protocol.test.mjs tests/platform/owner-recovery-linux-supervision.test.mjs tests/platform/owner-composition-host.test.mjs
node scripts/verify-owner-recovery-executor.mjs quality
node scripts/verify-owner-recovery-executor.mjs integration
node scripts/verify-owner-recovery-executor.mjs runtime
node scripts/verify-core.mjs integration
node --test tests/platform/backup/*.test.mjs
node scripts/verify-operator-backup.mjs
node scripts/verify-core.mjs integrity
node scripts/verify-identity.mjs unit
node --test tests/identity/administrative-attempts.test.mjs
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
node tests/isolation/api.mjs
node scripts/verify-lab.mjs unit
node scripts/verify-lab.mjs quality
node scripts/verify-lab.mjs integration
node scripts/verify-session-auth.mjs integration ui
node --test tests/platform/lifecycle/*.test.mjs
node scripts/verify-deployment-lifecycle.mjs
node scripts/verify-observability.mjs dedicated
```

Las integraciones necesitan `postgres:16`. CI comprueba su disponibilidad con `scripts/ci/acquire-postgres.mjs` y hace reintentos acotados ante fallos transitorios de descarga. Si la adquisición falla, la integración queda bloqueada.

El fixture de principales de Core requiere Linux desechable, `getfacl` y
`setfacl` del paquete `acl`, y los binarios aprobados:

```bash
sudo "$(command -v node)" tests/isolation/principals.mjs "$(command -v php)"
```

Crea cuentas y grupos temporales para dos instalaciones, verifica accesos
efectivos, muta y restablece NSS, modos, propietario y ACL y prueba en PHP
la ausencia de cada caché protegida. Puede reproducirse en Docker Linux.
Las unitarias de plataforma también ejercitan el descriptor de cuenta única
en Windows.

Para unidades systemd, `sudoers`, admisión y certificación de parada:

```bash
node --test tests/platform/systemd-profile.test.mjs
sudo "$(command -v node)" tests/isolation/units.mjs
```

La primera es pura y corre también en Windows (generación de unidades y
`sudoers` contra el contrato, entorno cerrado, lista de propiedades y
certificación con un host simulado). La segunda exige Linux desechable con
systemd como PID 1 (cgroup v2), `sudo`, `acl` y `busctl`; el runner
`ubuntu-24.04` lo cumple. En local se reproduce en un contenedor Ubuntu 24.04
`--privileged --cgroupns=host` con `/sbin/init` como PID 1. Dura unos 2 min por
las dos esperas de `TimeoutStopSec=30s`.

Para el adaptador Linux de custodia, usar Ubuntu 24.04 x64 con GCC, binutils,
headers UAPI, glibc y un espacio de cuentas desechable. Ejecutar los dos
binarios contra el mismo fixture de cuentas reales.

```bash
out=$(mktemp -d)
bash scripts/platform/build-custody-linux.sh "$out/release"
bash scripts/platform/build-custody-linux.sh "$out/sanitized" sanitized
for release in release sanitized; do
  injection=0; [ "$release" = sanitized ] && injection=1
  sudo env APOLLO_CUSTODY_BINARY="$out/$release/apollo-custody-linux" APOLLO_CUSTODY_INJECTION="$injection" \
    "$(command -v node)" --test tests/isolation/custody-linux.test.mjs
done
node --test tests/isolation/custody-linux-provenance.test.mjs
```

En GitHub Actions, la validación de custodia se ejecuta dividida en tres jobs
paralelos bajo `needs.changes.outputs.core == 'true'`: `custody-build`
(principales, systemd, compilación única `release` con `APOLLO_REQUIRE_VERIFIED_SOURCE=1`
y `sanitized`, suites nativas, publicación de ambos artefactos y digests SHA-256),
`custody-journal` (consume el artefacto `release`, comprueba su hash SHA-256
byte a byte con `sha256sum -c -` y ejecuta `units.mjs --custody-journal`) y
`custody-adoption` (cuatro piernas por variante `release` / `sanitized` y
camino `new-tree` / `in-place`). Cada pierna verifica el digest del ELF y
ejecuta `units.mjs --adoption-cli=new-tree` o `units.mjs --adoption-cli=in-place`.
El selector sin valor ejecuta ambos caminos. Árbol nuevo cubre G1–G5 y el
camino in situ conserva sus preflights, interrupciones y rollback. La pierna
`release, in-place` también ejecuta `--adoption-checkpoint`,
`--managed-adoption` y `--adoption-first-start` (G6 de ambos caminos). La
variante sanitizada activa la inyección en los dos caminos de la CLI.
Los límites de árbol nuevo e in situ son 37 y 22 min en release, y 36 y 14
min en sanitizado. Las mediciones hospedadas y el cálculo con reservas
están en [ADR-0025](../decisions/0025-hosted-ci-with-budget-controls.md#partición-de-adopción-tras-52804f2).
El ELF de release solo declara la revisión del commit cuando `git status` está
limpio en las rutas del adaptador y del build y `APOLLO_SOURCE_REVISION` o
`GITHUB_SHA`, si existen, coinciden con `HEAD`; si no, el manifiesto y el SBOM
indican `unverified` y no nombran ningún commit. `APOLLO_REQUIRE_VERIFIED_SOURCE=1`
hace fallar ese caso antes de compilar. La variante con ASan y UBSan se usa en
pruebas y es la única que compila los puntos de inyección deterministas de las
pruebas de carrera. `ci-required` verifica la paridad de omisión con `core` para
los jobs de custodia, incluidas las cuatro piernas de adopción. Falla si una
pierna falla, se cancela o se omite cuando aplica `core`.

Para cambios de respaldo, restauración o activación, ejecutar antes del push
`node --test tests/platform/backup/*.test.mjs` y
`node scripts/verify-operator-backup.mjs` con PHP, Docker y la composición Core
preparados. El verificador exige la revisión confirmada y el árbol rastreado
limpio. Crea bases desechables y usa los launchers dedicados de HTTP y worker
con un receptor SMTP local sintético. El mismo paso del job Core ejecuta ambos
comandos.


Antes de publicar cambios en `tests/isolation/`, ejecutar la suite de aislamiento con
Docker y un commit local limpio. Consultar los requisitos y el alcance de la
[regresión de aislamiento](api-isolation.md).


Estos controles incluyen builds, cachés reales, colas, contrato, migración y rollback; no basta arrancar una pantalla. Las ampliaciones M1 de ramas todavía no integradas conservan además sus suites propias de aislamiento, recuperación y backups al integrarse.

## Dependencias, procedencia y licencias

```powershell
node --test tests/legal/*.test.mjs
node scripts/verify-core.mjs integrity
node scripts/legal-inventory.mjs --verify-sources
```

La verificación de fuentes requiere core y herramientas frontend/contratos materializados con sus locks, y mantiene avisos, SBOM, allowlist y excepciones aprobadas. El workflow semanal de Composer ejecuta preparación, integridad y auditoría de la misma composición.

## Historial

Los resultados antiguos de GitHub Actions y los informes de M0 permanecen como evidencia histórica de aquellas revisiones. Los cuatro contextos históricos se consolidan en `ci-required`, el único check previsto en el ruleset.
