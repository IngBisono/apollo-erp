# Base ejecutable de Apollo — APOLLO-011

## Alcance y estructura

Esta entrega es una base CLI de desarrollo, no un ERP listo para operar ni un despliegue web. No contiene datos reales ni inicia servicios accesibles por Internet.

- `apps/core/`: checkout generado de AureusERP `070cacc4ec39939ac3ddbf3f62cbad8bbd0000a9`, ignorado por Git.
- `apps/apollo/`: bootstrap y entrada CLI propios; registran la extensión explícitamente sin modificar los providers upstream.
- `modules/Apollo/Platform/`: identidad técnica, configuración inicial española y zona de negocio `America/Santo_Domingo`; almacenamiento UTC.
- `scripts/setup-core.mjs`: instalación reproducible y conservadora; rechaza otra revisión o cambios distintos de la composición aprobada.
- `scripts/verify-core.mjs` y `tests/core/`: controles de integridad, calidad y comportamiento.

La composición Laravel vive en infraestructura. No es aún la capa de dominio turístico ni una API pública. No se copian controladores de Aureus a módulos Apollo. El frontend y los contratos versionados llegan en APOLLO-012/014/022.

## Requisitos e instalación

Usar Node de `.node-version`, PHP 8.3.35 y extensiones documentadas en [local-environment.md](local-environment.md), Composer 2.10.3, Git con rutas largas habilitadas en Windows y Docker con contenedores Linux. Las verificaciones se ejecutan localmente según [ADR-0023](../decisions/0023-local-validation-without-hosted-ci.md); Ubuntu 24.04 es el entorno Linux de referencia. Se necesita Internet para la primera descarga y auditorías de vulnerabilidades.

Desde la raíz del repositorio:

```powershell
node scripts/setup-core.mjs
php apps/apollo/artisan apollo:about
```

El resultado de `apollo:about` es JSON sin credenciales: aplicación, idioma, zona de negocio y zona de almacenamiento. El español inicial es configuración de locale, no una afirmación de que todas las traducciones upstream ya estén completas.

El instalador aplica los parches aprobados de dependencias y assets públicos
de Filament, instala el lock con `composer install --no-scripts` y ejecuta
explícitamente `package:discover`. La composición excluye NativePHP y evita
registrar Barcode. Repetir el instalador es seguro para un checkout aprobado.

Si `apps/core` ya tiene la composición de `2fcef9a`, `f084ad7` (PR #139),
`5f4eece` (PR #145, sin los assets de Filament v5.12.1), `c30250f` (Laravel
v13.40.0), `6ac9ee3` (Laravel v13.43.0), `4c1b526` (Laravel v13.44.1),
`d39a61e` (CommonMark 2.10.3), `904b3a4` (Pint v1.29.3 y HTML5 2.11.0),
`7f45b2c` (Pint v1.32.3 y HTML5 2.12.0), `a9983e2` (CommonMark 2.10.9), `bafaf44` (CommonMark 2.11.1), `1c2b9fa` (Carbon 3.15.2) o `3687873` (Livewire v4.4.9),
ejecuta de nuevo
`node scripts/setup-core.mjs` y luego `node scripts/verify-core.mjs integrity`.
El instalador verifica el pin y compara el árbol Git de la composición por
contenido. Si coincide con un árbol histórico aprobado, aplica la transición
al parche vigente en una sola operación. Conserva `.env` y los demás archivos locales
ignorados ajenos a la instalación. Composer sincroniza las dependencias con el
lock y se regeneran las cachés de descubrimiento de paquetes. Si hay cambios
adicionales o una composición desconocida, revisa el estado de `apps/core` y
resguarda tus cambios antes de volver a intentar.

La verificación de composición calcula los árboles SHA-1 en memoria. Lee los
blobs del pin y usa `git hash-object --stdin-paths` para normalizar los
archivos de dependencias según los atributos del checkout. Comprueba los bytes
de los assets contra las identidades completas del parche binario, incluidas
las rutas nuevas exactas. Rechaza repositorios
SHA-256 y filtros `clean` o `process` configurados para rutas rastreadas.
Desactiva los filtros externos, `core.fsmonitor` y los bloqueos opcionales de Git.
Ignora `GIT_CONFIG` para detectar filtros en la configuración efectiva del checkout.
Mantiene desactivados `core.autocrlf` y `core.safecrlf` para respetar la regla LF
del pin. Desactiva `core.ignoreStat`, `core.sparseCheckout` y `core.splitIndex`.
Excluye los diffs externos, textconv, los objetos de reemplazo y la descarga
implícita de objetos. Setup fija `apply.ignoreWhitespace=no` para aplicar el parche.
La verificación no crea índices, objetos Git ni directorios temporales. La
transición que escribe en el checkout se ejecuta desde `setup-core`.

ADR-0019 añadió la reautenticación de Filament por CVE-2026-104181.
[ADR-0026](../decisions/0026-filament-security-remediation.md) fija la familia
en v5.12.1 y registra los cambios transitivos obligatorios.
El pin Aureus permanece igual. Las pruebas de composición comprueban la versión
de toda la familia y los guards de contraseña de las acciones MFA upstream;
no sustituyen las pruebas E2E de autenticación propias de APOLLO-020.

[ADR-0022](../decisions/0022-symfony-security-composition.md) estableció la
remediación de HTTP Foundation y YAML ante CVE-2026-108082 y CVE-2026-109413.
[ADR-0024](../decisions/0024-core-composer-security-remediation.md) registra
la actualización anterior del issue #13. ADR-0026 revisa el pin de Livewire y
[ADR-0028](../decisions/0028-laravel-framework-security-remediation.md) registra
las actualizaciones de Laravel. El addendum del 2026-12-10 fijó Guzzle 7.17.4,
Laravel v13.46.0, Boost v2.9.0, MCP v1.2.1 y Carbon 3.15.2, con cuatro
dependencias transitivas requeridas por Composer.

`node scripts/verify-symfony-security.mjs` sigue comprobando los encabezados con
un presupuesto PCRE acotado, los separadores de espacios y la profundidad del
lexer YAML. También se requieren auditoría, integridad y regresión completa.

`APOLLO_PHP` permite elegir el binario PHP; `APOLLO_COMPOSER_PHAR` permite elegir Composer. En Windows se detecta la instalación versionada bajo `%LOCALAPPDATA%/ApolloTools/composer`. En otros entornos se utiliza `composer` desde PATH.

### Addendum 2026-12-10 — CommonMark

El segundo addendum de [ADR-0028](../decisions/0028-laravel-framework-security-remediation.md)
fija `league/commonmark` en `2.10.9` para cerrar los tres avisos de Packagist.
`node scripts/setup-core.mjs` actualiza la composición aprobada de `d39a61e`.
Después, `node scripts/verify-core.mjs integrity` comprueba la composición y
`node scripts/verify-core.mjs audit` comprueba el lock sin exclusiones.

### Addendum 2026-12-13 — Pint y HTML5

El addendum de [ADR-0028](../decisions/0028-laravel-framework-security-remediation.md)
fija `laravel/pint` en `v1.32.3` y `masterminds/html5` en `2.12.0`.
`node scripts/setup-core.mjs` actualiza la composición aprobada de `904b3a4`.
Después, `node scripts/verify-core.mjs integrity` comprueba la composición y
`node scripts/verify-core.mjs audit` comprueba el lock sin exclusiones.

### Addendum 2026-12-16 — Guzzle, Nette, Symfony y phpdotenv

El addendum de [ADR-0028](../decisions/0028-laravel-framework-security-remediation.md)
fija `guzzlehttp/guzzle` en `7.19.1`, su dependencia `guzzlehttp/psr7` en
`2.13.8`, `nette/php-generator` en `v4.2.5`, siete componentes Symfony en
`v7.4.27` y `vlucas/phpdotenv` en `v5.8.1`.
`node scripts/setup-core.mjs` actualiza el árbol aprobado de `7f45b2c`.
Después, `node scripts/verify-core.mjs integrity` comprueba la composición y
`node scripts/verify-core.mjs audit` comprueba el lock sin exclusiones.

### Addendum 2026-12-22 — CommonMark 2.11.1

La composición fija `league/commonmark` en `2.11.1` (BSD-3-Clause) para corregir
[GHSA-3jp3-hwvj-8g9p](https://github.com/advisories/GHSA-3jp3-hwvj-8g9p).
`node scripts/setup-core.mjs` actualiza el árbol aprobado de `a9983e2`.
Los controles `integrity` y `audit` de `scripts/verify-core.mjs` verifican
la composición y el lock resultantes.

### Addendum 2026-12-24 — Eloquent Power Joins 4.4.1

La composición fija `kirschbaum-development/eloquent-power-joins` en `4.4.1` (MIT) para corregir
[GHSA-x2qr-f49m-x39g](https://github.com/advisories/GHSA-x2qr-f49m-x39g) (`PKSA-tkkk-wfhx-zrgy`).
`node scripts/setup-core.mjs` actualiza el árbol aprobado de `bafaf44`.
Los controles `integrity` y `audit` de `scripts/verify-core.mjs` verifican
la composición y el lock resultantes.

### Addendum 2026-12-27 — Carbon 3.17.0

La composición fija `nesbot/carbon` en `3.17.0` (MIT) para corregir
[GHSA-5cvh-686p-h46c](https://github.com/CarbonPHP/carbon/security/advisories/GHSA-5cvh-686p-h46c) (`PKSA-b3p7-s4gx-q5h5`) y
[GHSA-3hfg-7jjg-93f8](https://github.com/CarbonPHP/carbon/security/advisories/GHSA-3hfg-7jjg-93f8) (`PKSA-nd2j-dhbc-377c`).
`node scripts/setup-core.mjs` actualiza el árbol aprobado de `1c2b9fa`.
Los controles `integrity` y `audit` de `scripts/verify-core.mjs` verifican
la composición y el lock resultantes.

### Addendum 2026-12-29 — Livewire, Email Validator, HTML5, Nette y CommonMark

La composición fija versiones corregidas de seis dependencias de ejecución:

- `livewire/livewire` v4.4.14 (MIT): [GHSA-cj62-77f8-5j8p](https://github.com/livewire/livewire/security/advisories/GHSA-cj62-77f8-5j8p), crítica, ejecución remota de código.
- `egulias/email-validator` 4.0.7 (MIT): [GHSA-gqww-hx7q-rvqm](https://github.com/egulias/EmailValidator/security/advisories/GHSA-gqww-hx7q-rvqm), [GHSA-8fc8-4g95-gg3h](https://github.com/egulias/EmailValidator/security/advisories/GHSA-8fc8-4g95-gg3h) y [GHSA-9h5m-6mj8-8r36](https://github.com/egulias/EmailValidator/security/advisories/GHSA-9h5m-6mj8-8r36). Exige `doctrine/lexer` 3.0.3 y `symfony/polyfill-intl-idn` v1.43.0 (MIT).
- `masterminds/html5` 2.15.1 (MIT): ocho avisos, entre ellos [GHSA-c8mh-53w2-xfxq](https://github.com/Masterminds/html5-php/security/advisories/GHSA-c8mh-53w2-xfxq) y [GHSA-qx53-78cf-2vg2](https://github.com/Masterminds/html5-php/security/advisories/GHSA-qx53-78cf-2vg2).
- `nette/php-generator` v4.2.7 y `nette/utils` v4.1.7 (BSD-3-Clause): GHSA-gf66-crvh-w4mc y GHSA-hccp-p4jh-xqp3.
- `league/commonmark` 2.12.1 (BSD-3-Clause): [GHSA-5gh6-chcf-gvwv](https://github.com/thephpleague/commonmark/security/advisories/GHSA-5gh6-chcf-gvwv).

`node scripts/setup-core.mjs` actualiza el árbol aprobado de `3687873`.
Los controles `integrity` y `audit` de `scripts/verify-core.mjs` verifican
la composición y el lock resultantes.

### Excepción de audit vigente — `openspout/openspout` 4.32.0

El mantenedor (Javier) decidió el 2026-12-23 conservar la librería y aceptar un
único aviso: [GHSA-84qc-g7hh-cwgg](https://github.com/openspout/openspout/security/advisories/GHSA-84qc-g7hh-cwgg)
(`PKSA-fzw3-cjhk-3239`, sin CVE, severidad alta), un agotamiento de memoria al
leer un ODS o XLSX manipulado en las versiones `3.4.0–5.16.0`.

No aplica al uso actual: solo se escribe, no se lee. `filament/actions` usa el
Writer en la exportación XLSX. `verify-core.mjs integrity` falla si aparece
`OpenSpout\Reader` en `modules/`, `apps/apollo/` o los plugins de `apps/core`.

`verify-core.mjs audit` solo pasa si el informe de Composer contiene exactamente
ese aviso con `4.32.0` en el lock. Falla con cualquier otro aviso, otra versión,
paquetes abandonados o filtrados, repositorios inaccesibles o cuando el aviso
desaparece. `composer audit` ejecutado a mano seguirá informando el aviso.

Retirar la excepción (`scripts/core/openspout-exception.mjs`, sus pruebas y este
apartado) cuando el runtime use PHP 8.4 con un Filament compatible con
`openspout/openspout >= 5.16.1`, o cuando exista un parche en la rama 4.

## Verificación

Las pruebas de actualización leen los parches históricos desde
`tests/core/fixtures/`, incluidos en los clones superficiales de Apollo.

```powershell
node scripts/verify-core.mjs integrity
node --test tests/core/*.test.mjs
node scripts/verify-core.mjs quality
node scripts/verify-core.mjs audit
node scripts/verify-core.mjs integration
node scripts/verify-core.mjs integrity
```

- Integridad del pin, árbol Git de la composición autorizada, versiones instaladas contra `composer.lock` y archivos públicos registrados por Filament frente a su fuente instalada.
- Seguridad del instalador: rechaza repositorios/revisiones incompatibles y diferencias no autorizadas de la composición.
- Calidad: sintaxis PHP, Pint con la configuración upstream, PHPStan nivel 5 del módulo propio y arranque real Apollo.
- Auditoría: dependencias Composer runtime y desarrollo; falla si el servicio de auditoría falla o hay avisos distintos de la excepción vigente.
- Integración de la suite upstream de contactos y permisos, contexto de empresas y workflows contables. Verifica el provider Apollo, las tablas esperadas en PostgreSQL 16 y la entrega HTTP del JS del repetidor. Para ejecutar solo los controles de assets, usa `node scripts/verify-core.mjs assets`.

La integración crea un contenedor `apollo-test-<uuid>` con contraseña aleatoria y puerto dinámico solo en `127.0.0.1`. Fuerza las coordenadas de esa base; no acepta una base externa. Rechaza configuración/rutas Laravel cacheadas. Crea `.env.testing` de forma exclusiva y lo elimina únicamente si conserva su marcador; si ya existe un archivo del desarrollador, se detiene sin sobrescribirlo. No ejecutar dos integraciones simultáneas sobre el mismo checkout.

Los runners de integración esperan una consulta `SELECT 1` exitosa por TCP a la base exacta antes de migrar. `pg_isready` por socket no basta: durante la inicialización puede responder un servidor temporal antes de que exista `POSTGRES_DB`. La espera tiene intentos y consultas limitados; agotar el límite falla la prueba y mantiene la limpieza del contenedor.

Las pruebas upstream ejecutan `migrate:fresh`, instalan el ERP y utilizan datos sintéticos. Esto solo está autorizado en el contenedor generado por el runner. No ejecutar Pest directamente contra una base de desarrollo con datos que se necesiten conservar. Las pruebas generan cachés y marcadores en `apps/core/storage`; no convierten esa carpeta en una instalación operativa.

El bloque `finally` elimina el contenedor y su base desechable incluso si las pruebas fallan. Ante cierre forzado del proceso/equipo, inspeccionar `docker ps -a --filter label=app=apollo-foundation-test` y limpiar solo el contenedor exacto de esa ejecución; nunca usar un `prune` general.

## Límites

La prueba HTTP de assets abre un puerto efímero en loopback y sirve el
directorio público de Aureus. El alcance operativo sigue siendo la base CLI.
Build de React, navegador, accesibilidad y pruebas E2E de usuarios pertenecen
al siguiente corte. Antes de exposición real deben cerrarse identidad/MFA/API,
aislamiento, auditoría transaccional y cumplimiento legal de dependencias.
Véase la [matriz de adopción](../audits/aureus-adoption.md).

### Seguimiento R178 — Pint en Windows

La revisión R178 observó que `v1.32.2` falla en PowerShell normal con
`View [summary] not found` al ejecutar `node scripts/verify-core.mjs quality`.
La composición fija `v1.32.3`, que conserva el arreglo de seguridad y corrige
la resolución de vistas del PHAR en Windows. La comprobación de calidad debe
correrse en Windows con las variables de agente eliminadas del entorno.
