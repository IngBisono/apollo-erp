# ADR-0019: Corregir la gestión MFA de Filament sin cambiar el pin de Aureus

- Estado: Aceptado para desarrollo local; no habilita producción
- Fecha: 2026-10-05

## Contexto

El CI de APOLLO-020 detectó `CVE-2026-104181` / `GHSA-7m6h-rg42-m449`
en `filament/filament@v5.8.1`. Se reprodujo con `composer audit --locked`.
El aviso se incorporó a la base pública el 5 de octubre, después de las
verificaciones anteriores de M0. Una sesión comprometida podría cambiar la
configuración de MFA de aplicación sin conocer la contraseña actual.

## Decisión

Actualizar exclusivamente los doce paquetes existentes de la familia `filament/*`
de v5.8.1 a v5.8.3. El mantenedor identifica v5.8.3 como release corregida y su
changelog incluye las comprobaciones de contraseña de las acciones MFA.

La simulación y la actualización usan Composer 2.10.3, restricción temporal
`filament/*:5.8.3`, `--minimal-changes`, `--no-scripts` y `--no-plugins`.
No se agregan paquetes ni se actualizan otras familias. Mantener el pin Aureus
`070cacc4ec39939ac3ddbf3f62cbad8bbd0000a9`, las correcciones anteriores y la
exclusión móvil de ADR-0018. El único cambio upstream adicional es el lock de
dependencias, conservado en el parche de composición exacta.

Después de resolver con plugins desactivados, regenerar el autoload con
`composer dump-autoload --no-scripts --no-interaction` usando la allowlist ya
revisada de Aureus. Su merge-plugin registra los namespaces Webkul; omitirlo
también en esta etapa produciría un autoload incompleto. Ejecutar después
`package:discover` explícitamente. El instalador normal conserva esa allowlist.

Regenerar inventario/SBOM y evidencia de avisos MIT desde la revisión monorepo
`dee3e78f8ef6ad3be7f9b8653ebfe225f54ed950`, verificada contra el tag oficial.
No ignorar el advisory, desactivar auditoría ni modificar bibliotecas en vendor.

## Verificación y límites

Exigir auditoría sin avisos, composición exacta, control de versión/reauth en las
tres acciones MFA, calidad, integración PostgreSQL y CI Linux antes de integrar.
El control de código fuente no es un E2E de MFA: login, recuperación y MFA de
Apollo siguen pendientes dentro de APOLLO-020. Ningún usuario real ni sesión
operativa se modifica con esta remediación.

Fuentes: [aviso oficial](https://github.com/advisories/GHSA-7m6h-rg42-m449),
[release v5.8.3](https://github.com/filamentphp/filament/releases/tag/v5.8.3).
