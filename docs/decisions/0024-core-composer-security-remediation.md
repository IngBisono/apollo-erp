# ADR-0024: Remediación de avisos Composer en Core

- Estado: remediación técnica de M1, pendiente de revisión para integrar
- Fecha: 2026-11-28
- Referencia: issue #13

## Contexto

Composer detectó 24 avisos en 11 paquetes de runtime del lock de Apollo en
`2fcef9a`. La resolución incluye Laravel, Livewire, CSV, hojas de cálculo y
siete componentes Symfony. Se registra esta ronda por separado para preservar
el historial de ADR-0022 y sus comprobaciones de regresión.

## Decisión

Fijar en el lock las versiones mínimas compatibles que resuelven los avisos
conjuntamente. El parche `patches/aureuserp/070cacc4-apollo-composition.patch`
conserva el manifiesto, los providers y el pin AureusERP existentes.

| Paquete | Versión anterior | Versión fijada |
| --- | --- | --- |
| `laravel/framework` | `v13.31.0` | `v13.40.0` |
| `laravel/prompts` | `v0.3.24` | `v0.3.25` |
| `league/csv` | `9.28.0` | `9.28.1` |
| `livewire/livewire` | `v4.4.5` | `v4.4.8` |
| `phpoffice/phpspreadsheet` | `1.30.6` | `1.30.7` |
| `symfony/html-sanitizer` | `v7.4.18` | `v7.4.24` |
| `symfony/http-foundation` | `v7.4.21` | `v7.4.24` |
| `symfony/http-kernel` | `v7.4.18` | `v7.4.24` |
| `symfony/mailer` | `v7.4.17` | `v7.4.24` |
| `symfony/mime` | `v7.4.18` | `v7.4.22` |
| `symfony/routing` | `v7.4.18` | `v7.4.24` |
| `symfony/yaml` | `v7.4.18` | `v7.4.23` |

Laravel `v13.40.0` requiere Prompts `^0.3.25`. Symfony HTTP Kernel `v7.4.24`
requiere HTTP Foundation `^7.4.24 || ^8.1.12`. Foundation `v7.4.24` es la
primera versión de la rama compatible con PHP 8.3 que satisface ese requisito.
Composer actualiza 12 paquetes y conserva el conjunto de dependencias.

Laravel añade la conexión a la firma del aviso de pausa y reanudación de cola.
El adaptador de Apollo acepta la firma nueva y emite únicamente el estado.

Resolver con restricciones temporales exactas y `--minimal-changes --no-scripts
--no-plugins --no-install`. Instalar luego desde el lock con la lista de plugins
aprobada y ejecutar `package:discover` explícitamente. Regenerar la evidencia de
avisos MIT, el inventario y el SBOM desde las distribuciones instaladas.

## Validación y reversibilidad

Ejecutar los grupos Base, Core y Dependencias según la
[guía de validación local](../development/local-validation.md). Conservar la
regresión de encabezados y YAML de ADR-0022. Al repetir
`node scripts/setup-core.mjs`, el instalador acepta la composición histórica de
`2fcef9a` solo si coincide el pin de AureusERP y el SHA-256 del diff completo
normalizado. Revierte ese parche, aplica el actual e instala desde el lock.
Los cambios adicionales, los archivos fuente sin seguimiento y otras
composiciones se rechazan antes de Composer. Tras actualizar, exigir
`node scripts/verify-core.mjs integrity`. Ante una regresión, mantener el bloqueo
de publicación de cualquier lock con avisos activos.
