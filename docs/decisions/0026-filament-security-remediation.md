# ADR-0026: Actualizar Filament para cerrar los avisos de noviembre

- Estado: remediación técnica de M1, pendiente de revisión para integrar
- Fecha: 2026-11-30
- Referencia: issue #13

## Contexto

La auditoría del lock en `f084ad7` detectó 23 avisos en siete paquetes de Filament
v5.8.3. El mayor piso corregido de la rama 5.x es v5.12.1. Esta ronda tiene
un ADR propio para preservar la decisión de reautenticación de ADR-0019 y el
registro de la resolución Composer anterior en ADR-0024.

## Decisión

Fijar los doce paquetes `filament/*` existentes en v5.12.1. Los paquetes
afectados son `actions`, `filament`, `forms`, `notifications`, `schemas`,
`support` y `tables`. El resto comparte la versión de la familia.

El pin AureusERP `070cacc4ec39939ac3ddbf3f62cbad8bbd0000a9`, su manifiesto
y los providers se conservan. La simulación de Composer sobre el lock exige
tres cambios adicionales:

| Paquete | Cambio | Motivo |
| --- | --- | --- |
| `livewire/livewire` | v4.4.8 → v4.4.9 | Filament Support requiere `^4.4.9` |
| `ueberdosis/tiptap-php` | 2.2.0 → 2.2.1 | Filament Forms requiere `^2.2.1` |
| `composer/class-map-generator` | Alta en 1.9.0 | Filament Support requiere `^1.6` |

Actualizar con restricciones temporales exactas para Filament, Livewire y
Tiptap, y usar `--minimal-changes --no-scripts --no-plugins --no-install`.
El solver selecciona Class Map Generator dentro de su rango y conserva las
demás entradas. Instalar desde el lock con la allowlist existente y descubrir
los paquetes explícitamente. Regenerar avisos MIT, inventario y SBOM a partir
de las distribuciones instaladas y del [tag oficial de Filament](https://github.com/filamentphp/filament/releases/tag/v5.12.1),
que apunta a `1a1114ee9894e273d6ab7067c5a17fe7e8f15a82`.

El pin versiona los JS, CSS y fuentes del panel en `public/js`,
`public/css` y `public/fonts`. El hook upstream `filament:upgrade` llama a
`filament:assets`, que copia los componentes Alpine, scripts, estilos, temas
y fuentes registrados. Con `composer install --no-scripts`, Aureus conserva
los bundles del pin y le falta `public/js/filament/forms/components/repeater.js`.
Generar el parche `070cacc4-filament-assets.patch` ejecutando
`php artisan filament:assets` sobre el pin limpio con la composición de
dependencias v5.12.1 instalada y después de `package:discover`.
El parche binario conserva los bytes publicados de 27 archivos actualizados
y siete archivos nuevos. Las fuentes y los assets de plugins publicados por
el comando coinciden con los del pin.

## Actualización y validación

El instalador acepta los árboles Git exactos de las composiciones de
`2fcef9a`, `f084ad7` (PR #139) y `5f4eece` (PR #145, antes de publicar los
assets). La transición aplica juntos los cambios de dependencias y assets en
una sola operación. Las pruebas usan copias versionadas de los parches y
conservan el rechazo de cambios locales. La prueba de ADR-0019 sigue verificando la
contraseña actual en las tres acciones MFA y el guard activo del panel.

Integridad arranca Aureus, enumera los archivos locales del registro de
Filament y compara cada archivo público con su fuente instalada. Integración
también solicita el JS del repetidor por HTTP y verifica el tipo y contenido
de la respuesta. `node scripts/verify-core.mjs assets` ejecuta ambos controles
sin iniciar PostgreSQL.

Exigir auditoría sin avisos, integridad del lock instalado y los controles
Core y Legal. El CI hospedado ejecuta el grupo Core completo de ADR-0025.
Los avisos y versiones de esta ronda se publican en el
[registro oficial de Filament](https://github.com/filamentphp/filament/security/advisories).
