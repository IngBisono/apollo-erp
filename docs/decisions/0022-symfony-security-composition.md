# ADR-0022: Actualización acotada de dos componentes Symfony

- Estado: remediación técnica dentro de M1 autorizado; aceptación CI pendiente
- Fecha: 2026-10-16

## Contexto

El CI del PR #122 detectó CVE-2026-108082 en HTTP Foundation v7.4.18 y
CVE-2026-109413 en YAML v7.4.14. Son avisos publicados por Symfony el 15 de
octubre; el lock previamente verificado no constituye aprobación permanente.
La auditoría permanece activa y bloquea la integración.

## Decisión

Aplicar el mecanismo de composición exacta de ADR-0019, sin cambiar Aureus
`070cacc4ec39939ac3ddbf3f62cbad8bbd0000a9` ni editar manualmente vendor:
actualizar únicamente HTTP Foundation a v7.4.21 y YAML a v7.4.18 con Composer.
La simulación confirmó cero instalaciones/eliminaciones y dos actualizaciones.
No se cambian manifiesto, familias restantes, licencias, privilegios o datos.

HTTP Foundation v7.4.21 incorpora también la corrección de compatibilidad del
separador de espacios posterior al arreglo inicial de seguridad. YAML v7.4.18
limita la recursión del lexer inline mediante el estado de profundidad existente.
Se conservan los avisos MIT y se regeneran evidencia, inventario y SBOM.

Los releases también ajustan lecturas fallidas/serialización de handlers de
sesión, patrones de hosts/IP y algunos escalares YAML. Se revisó el diff completo;
Apollo no declara subclases propias de esos handlers. Esto no sustituye la
regresión HTTP/sesiones/navegador y contabilidad exigida antes de integrar.

Resolver con restricciones temporales exactas, `--minimal-changes`, `--no-scripts`
y `--no-plugins`. Regenerar después el autoload con la allowlist de plugins ya
revisada y sin scripts, y ejecutar `package:discover` explícitamente. El diff
upstream generado se conserva en el parche de composición; no se omiten checks.

Para un checkout local con la composición anterior, comprobar primero su pin y
diff exacto aprobado; no resetear ni sobrescribir cambios del desarrollador.
Ejecutar la misma actualización acotada antes de repetir `setup-core.mjs` y exigir
`verify-core.mjs integrity`. El instalador conserva su rechazo de una composición
desconocida: no intenta reparar silenciosamente un checkout modificado.

## Verificación y reversibilidad

Se observaron dos RED locales independientes y acotados: pérdida de directivas
Cache-Control con presupuesto PCRE pequeño y falta de límite del lexer YAML
ante 32 caracteres de anidación incompleta. No se ejecutaron cargas de DoS.
Exigir GREEN con parseo válido y separador de espacios, auditoría sin avisos,
integridad, calidad, integración PostgreSQL y cuatro checks CI antes de aceptar.
La vuelta a una composición vulnerable no es un rollback operativo aceptable;
ante regresión se mantiene el bloqueo hasta una corrección compatible.

Fuentes primarias: [HTTP Foundation](https://symfony.com/cve-2026-108082),
[YAML](https://symfony.com/cve-2026-109413).
