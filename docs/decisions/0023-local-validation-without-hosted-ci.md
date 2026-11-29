# ADR-0023: Validación local antes de publicar, sin CI de GitHub

- Estado: Sustituido por [ADR-0025](0025-hosted-ci-with-budget-controls.md) para CI, checks requeridos y alcance de la validación local. Se conserva como registro histórico.
- Fecha: 2026-10-29
- Aprobación: petición explícita del propietario de eliminar el CI del repositorio y publicar después de pasar los filtros localmente.

## Contexto

Los minutos de GitHub Actions limitan la ejecución del proyecto. El propietario decide ejecutar las verificaciones en el entorno de desarrollo y utilizar GitHub para código, revisión, versiones y seguimiento.

## Decisión

- Desactivar GitHub Actions para `IngBisono/apollo-erp` y retirar sus cuatro workflows del árbol vigente. Los archivos históricos permanecen recuperables mediante Git.
- Retirar del ruleset de `main` únicamente `required_status_checks`. Conservar PR obligatorio, conversaciones resueltas, prohibición de borrado/force-push y ausencia de bypass.
- Pasar todos los filtros locales aplicables antes de hacer push. Un fallo o un control aplicable sin ejecutar impide publicar el incremento como validado. Registrar comandos, resultados, entorno y revisión comprobada en la PR; no fabricar checks exitosos.
- Conservar pruebas, análisis estático, tipos, builds, E2E, accesibilidad, auditorías de dependencias/licencias, integración, migraciones, rollback y evidencia Windows/Linux. Los comandos están en [validación local](../development/local-validation.md).
- La aceptación integral de M1 continúa requiriendo la combinación final completa. Una suite parcial, un mock o una ejecución Linux no acredita Windows ni sustituye PostgreSQL/HTTP reales.
- Los helpers exclusivos de aprovisionamiento de GitHub en `scripts/ci` y sus pruebas unitarias se conservan como herramientas históricas; no se ejecutan ni se falsifica `GITHUB_ACTIONS` para usarlos en local.

## Consecuencias y reversibilidad

GitHub deja de ejecutar y acreditar automáticamente los filtros. La revisión debe contrastar evidencia local vigente antes de integrar; `main` sigue requiriendo PR. Eliminar workflows no equivale a eliminar pruebas ni a cerrar M1.

Esta decisión sustituye exclusivamente las exigencias operativas de Actions de ADR-0014, del plan y del cierre M1. No reescribe evidencia histórica ni cambia alcance funcional, licencias, milestones o IDs.

Reactivar CI exige una nueva decisión explícita, restaurar workflows desde Git y volver a configurar sus checks. Las ramas antiguas pueden conservar YAML, pero Actions permanece desactivado para todo el repositorio.
