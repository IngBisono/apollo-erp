# ADR-0027: Actualizar Laravel para cerrar GHSA-cq3g-fj94-c8p3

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
