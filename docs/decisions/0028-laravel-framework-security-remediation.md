# ADR-0028: Actualizar Laravel para cerrar GHSA-cq3g-fj94-c8p3

- Estado: remediación técnica de M1, pendiente de revisión para integrar
- Fecha: 2026-12-02
- Referencia: issue #13

## Contexto

El 2026-12-03 (UTC) se publicó GHSA-cq3g-fj94-c8p3 / CVE-2026-142611, de
severidad media, «Laravel: Empty array key validation bypass». Afecta a
`laravel/framework` `>= 13.0.0` y `< 13.43.0`. La composición aprobada en
`c30250f` fija v13.40.0, de modo que `node scripts/verify-core.mjs audit`
falla y el paso «Audit locked dependencies» del job `core` rompe todas las PR.

## Decisión

Fijar `laravel/framework` en v13.43.0, el primer piso corregido de la rama 13.x.
La simulación de Composer con una restricción temporal exacta,
`--minimal-changes --no-scripts --no-plugins --no-install`, produce una sola
operación de lock: `laravel/framework` v13.40.0 → v13.43.0. No cambia ninguna
otra dependencia, ni mayor ni de licencia (MIT). Los requisitos nuevos de
v13.43.0 (por ejemplo `league/uri ^7.6`) ya los cumple el lock vigente.

El pin AureusERP `070cacc4ec39939ac3ddbf3f62cbad8bbd0000a9`, `composer.json`,
los providers y los assets de Filament (`070cacc4-filament-assets.patch`) no
cambian. Solo se regenera el hunk de `composer.lock` del parche de composición
y la evidencia legal del paquete (inventario, avisos y SBOM).

## Actualización y validación

El instalador acepta ahora también el árbol Git exacto de la composición de
`c30250f` (parche de dependencias más assets). La prueba usa una copia
versionada del parche anterior, `tests/core/fixtures/composition-c30250f.patch`
(el mismo parche de dependencias que introdujo `5f4eece`; la prueba de `c30250f`
le añade el parche de assets vigente). La transición se aplica en una sola
operación y conserva el rechazo de cambios locales.

Exigir auditoría sin avisos, integridad del lock instalado, calidad y los
controles Core y Legal. El CI hospedado ejecuta el grupo Core completo de ADR-0025.
Detalle del aviso: [GHSA-cq3g-fj94-c8p3](https://github.com/advisories/GHSA-cq3g-fj94-c8p3).

## Addendum 2026-12-03: GHSA-c25c-x5r7-2v5m

- Fecha: 2026-12-03 (publicado a las 00:07 UTC del 2026-12-04)
- Referencia: issue #13

Se publicó GHSA-c25c-x5r7-2v5m / CVE-2026-142610, de severidad alta, «Numeric
validation can exhaust resources via extreme exponent input». Afecta a
`laravel/framework` `>= 13.0.0` y `< 13.44.1`. La composición de `6ac9ee3` fija
v13.43.0, así que el paso de auditoría del job `core` falla en todas las PR.

Se fija `laravel/framework` en v13.44.1, el primer piso corregido de la rama 13.x.
La simulación de Composer con `--with laravel/framework:13.44.1 --minimal-changes
--no-scripts --no-plugins --no-install` produce una sola operación de lock:
`laravel/framework` v13.43.0 → v13.44.1 (referencia
`8a8c4a84852869e13190d89f9da873cd9a70f14c`). El único otro cambio del hunk es la
restricción `require-dev` de `jasonmccreary/double` (`^1.1` → `^1.2.1`) dentro de
los metadatos del propio paquete; no cambia ningún paquete instalado ni su licencia
(MIT). `composer audit` no informa avisos.

El pin AureusERP, `composer.json`, los providers y los assets de Filament no
cambian. Se regenera el hunk de `composer.lock` del parche de composición y la
evidencia legal del paquete. El instalador acepta además el árbol Git exacto de la
composición de `6ac9ee3` (Laravel v13.43.0) como árbol previo aprobado, con su
fixture `tests/core/fixtures/composition-6ac9ee3.patch` (más el parche de assets
vigente) y su prueba de transición.
Detalle del aviso: [GHSA-c25c-x5r7-2v5m](https://github.com/advisories/GHSA-c25c-x5r7-2v5m).

## Addendum 2026-12-10 — Avisos de Composer en cinco paquetes

El job `core` de la PR #172 falló en `node scripts/verify-core.mjs audit`.
La ejecución local sobre `4c1b526` reprodujo 21 avisos para la misma composición.
Se actualiza el lock con restricciones temporales, una lista explícita de paquetes
y `--minimal-changes`. Los pisos corregidos se resuelven en la rama mayor vigente
de cada paquete, salvo MCP, que requiere v1.2.1 para cerrar todos sus avisos.

| Paquete | Lock anterior | Lock corregido | Avisos locales |
| --- | --- | --- | ---: |
| `guzzlehttp/guzzle` | 7.15.5 | 7.17.4 | 5 |
| `laravel/framework` | v13.44.1 | v13.46.0 | 10 |
| `laravel/boost` | v2.4.13 | v2.9.0 | 1 |
| `laravel/mcp` | v0.9.1 | v1.2.1 | 3 |
| `nesbot/carbon` | 3.14.0 | 3.15.2 | 2 |

Boost v2.5.5 corrige su aviso, pero hasta v2.8.1 admite exclusivamente MCP 0.x.
Boost v2.9.0 es la primera versión compatible con MCP v1.2.1 y requiere
`laravel/roster` ^1.0.0, que pasa de v0.5.1 a v1.0.0. Guzzle 7.17.4 exige
`guzzlehttp/promises` ^2.6.2 y `guzzlehttp/psr7` ^2.13.7, que pasan de 2.5.3 y
2.13.1 a sus pisos respectivos. Carbon 3.15.2 incorpora `symfony/polyfill-time`
^1.0, resuelto en v1.42.0, la única versión estable disponible.

Se conserva el manifiesto de Composer y se actualiza su lock dentro del parche
de composición. El instalador admite el árbol exacto `3f5f85422a8f0778f70b19608226834234ed9bf3`
de `4c1b526` para la transición, respaldado por
`tests/core/fixtures/composition-4c1b526.patch` y el parche vigente de assets.
El inventario, el SBOM y la evidencia registran la procedencia y los avisos MIT
de las nueve versiones resultantes. `composer audit --locked` exige cero avisos
y cero exclusiones para esta remediación. Referencia de seguimiento en el issue #13.

## Addendum 2026-12-10 — Avisos de League CommonMark

El audit del job `core` reprodujo en `d39a61e` los tres avisos de la PR #172
sobre `league/commonmark` 2.10.3. Packagist reportó los siguientes rangos:

| Aviso | Severidad | Versiones afectadas |
| --- | --- | --- |
| `PKSA-2bmm-q557-5vc9` | Media | `<=2.10.8` |
| `PKSA-m1cp-gj4q-vmzp` | Baja | `>=2.6.0,<2.10.8` |
| `PKSA-r8hh-2rbv-9n38` | Media | `>=2.0.0,<2.10.8` |

`2.10.9` es la primera versión publicada fuera de los tres rangos. Composer
la resuelve con `update league/commonmark:2.10.9 --minimal-changes` y modifica
solo ese paquete en el lock del parche de composición. El audit del job `core`
exige cero avisos sin exclusiones. [Avisos de CommonMark en Packagist](https://packagist.org/packages/league/commonmark/advisories).

El instalador admite el árbol previo exacto `1002257d94099608f55a7b58c1f78c1ade949788`
de `d39a61e`, respaldado por `tests/core/fixtures/composition-d39a61e.patch`,
el parche de assets vigente y una prueba de transición e idempotencia. El
inventario, el SBOM y la evidencia legal registran la procedencia y el aviso
BSD-3-Clause de `2.10.9`. Seguimiento en el issue #13.

## Addendum 2026-12-13 — Avisos de Pint y HTML5

El audit del job `core` reprodujo en `904b3a4` los tres avisos de la
PR #172 sobre `laravel/pint` v1.29.3 y `masterminds/html5` 2.11.0.

| Aviso | Severidad | Versiones afectadas | Primera versión parcheada |
| --- | --- | --- | --- |
| [PKSA-dsy9-9bhh-pkx6](https://github.com/laravel/pint/security/advisories/GHSA-x3fj-vxgr-g763) | Media | `<1.32.2` | `v1.32.2` |
| [PKSA-cnsr-z4mf-dxg5](https://github.com/Masterminds/html5-php/security/advisories/GHSA-pj59-fvjc-74pp) | Media | `<=2.11.0` | `2.12.0` |
| [PKSA-hwqc-tm2g-7g35](https://github.com/Masterminds/html5-php/security/advisories/GHSA-6c7p-58mg-f5jv) | Media | `<=2.11.0` | `2.12.0` |

Pint es una dependencia directa de desarrollo (`packages-dev`) y HTML5
es una dependencia transitiva de ejecución (`packages`). Ambas pertenecen a
`apps/core/composer.lock`, materializado por el parche de composición de
AureusERP. Composer actualiza solo esos dos paquetes mediante
`update laravel/pint:1.32.2 masterminds/html5:2.12.0 --minimal-changes`.
El audit exige cero avisos sin exclusiones.

El instalador admite el árbol previo exacto
`7a568c913743b4bc2693e3ac2942d2ebc3c796cc` de `904b3a4`. La prueba combina
`tests/core/fixtures/composition-904b3a4.patch` con el parche de assets vigente
y comprueba la transición y la segunda ejecución. El inventario, el SBOM y
la evidencia legal registran las distribuciones y los avisos MIT de ambas
versiones. Seguimiento en el issue #13.

## Seguimiento R178 — compatibilidad Windows de Pint

La revisión R178 reprodujo que Pint `v1.32.2` falla en una shell Windows normal
con `View [summary] not found` durante `node scripts/verify-core.mjs quality`.
Se fija `laravel/pint` en `v1.32.3`, que conserva la corrección del aviso
PKSA-dsy9-9bhh-pkx6 y corrige la resolución de vistas del PHAR en Windows
(commit upstream `bdc60704d2ca060a19d81049195adb72bcad253c`). El lock, la
composición, el inventario, el SBOM y la evidencia de avisos se regeneran para
esa versión. La aceptación requiere `quality` en PowerShell sin variables de
agente heredadas, además del audit sin exclusiones.

## Addendum 2026-12-16 — Guzzle, Nette, Symfony y phpdotenv

El audit del job `core` reprodujo 34 avisos de Packagist en nueve
dependencias de ejecución de la composición de `7f45b2c`.
La auditoría posterior encontró un aviso adicional en Guzzle
([GHSA-jxpx-53gf-mvvw](https://github.com/guzzle/guzzle/security/advisories/GHSA-jxpx-53gf-mvvw)).

| Paquete | Anterior | Parche mínimo | Avisos |
| --- | --- | --- | ---: |
| `guzzlehttp/guzzle` | `7.17.4` | `7.19.1` | 1 |
| `guzzlehttp/psr7` | `2.13.7` | `2.13.8` | 0 |
| `nette/php-generator` | `v4.2.2` | `v4.2.5` | 1 |
| `symfony/error-handler` | `v7.4.17` | `v7.4.27` | 1 |
| `symfony/html-sanitizer` | `v7.4.24` | `v7.4.27` | 6 |
| `symfony/http-foundation` | `v7.4.24` | `v7.4.27` | 8 |
| `symfony/http-kernel` | `v7.4.24` | `v7.4.27` | 6 |
| `symfony/mailer` | `v7.4.24` | `v7.4.27` | 2 |
| `symfony/mime` | `v7.4.22` | `v7.4.27` | 5 |
| `symfony/routing` | `v7.4.24` | `v7.4.27` | 3 |
| `vlucas/phpdotenv` | `v5.7.0` | `v5.8.1` | 2 |

Los rangos de Packagist en la serie Symfony 7.4 tienen como límite común
`7.4.27`. [GHSA-mp5c-9gfw-hcpj](https://github.com/nette/php-generator/security/advisories/GHSA-mp5c-9gfw-hcpj)
se cierra en `4.2.5`. Los avisos de phpdotenv
[GHSA-v37r-475v-c294](https://github.com/phpdotenv/phpdotenv/security/advisories/GHSA-v37r-475v-c294)
y [GHSA-3jfq-76j9-qmgg](https://github.com/phpdotenv/phpdotenv/security/advisories/GHSA-3jfq-76j9-qmgg)
se cierran en `5.8.1`, el primer parche disponible para ambos.

Guzzle `7.19.1` es la primera versión corregida en la rama 7 y requiere
`guzzlehttp/psr7` `^2.13.8`. Composer resuelve las once versiones exactas con
`update --minimal-changes` y conserva todas las demás entradas del lock y el
manifiesto. El audit del lock exige cero avisos sin exclusiones. La PR #180
incluye también la remediación de `semver` del frontend para que ambos audits
puedan pasar en la misma revisión.

El instalador admite el árbol previo exacto
`86e7178c9e144f6ad843cf67025afc26f89cd1ae` de `7f45b2c`. La prueba combina
`tests/core/fixtures/composition-7f45b2c.patch` con el parche de assets
vigente y verifica la transición y una segunda ejecución. El inventario, el
SBOM y los avisos de terceros registran las nuevas distribuciones y sus
licencias. Seguimiento en el issue #13.
