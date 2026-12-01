# Contribuir a Apollo

Apollo ha iniciado su desarrollo local autorizado, comenzando por APOLLO-011. Esto no autoriza publicar a produccion ni migrar datos reales de negocio.

## Flujo de trabajo

1. Seleccionar el issue unico de la tarea `APOLLO-*` y comprobar sus dependencias en `tasks/todo.md`.
2. Crear una rama corta desde `main` con el ID: `feat/APOLLO-xxx-descripcion`, `fix/APOLLO-xxx-descripcion`, `docs/APOLLO-xxx-descripcion`, `test/APOLLO-xxx-descripcion`, `chore/APOLLO-xxx-descripcion` o `security/APOLLO-xxx-descripcion`. Codex usa el prefijo obligatorio `codex/APOLLO-xxx-descripcion`.
3. Mantener cada commit enfocado, referenciar el ID/issue y usar un mensaje imperativo compatible con Conventional Commits.
4. No modificar el nucleo de AureusERP. Las extensiones de Apollo deben vivir en plugins, adaptadores o contratos propios.
5. Agregar pruebas proporcionales al riesgo y pasar los filtros rápidos y unitarios del área antes del push. Registrar comandos, resultados y revisión exacta según `docs/development/local-validation.md`.
6. Documentar decisiones arquitectonicas o incompatibilidades relevantes mediante un ADR.
7. Abrir un pull request que enlace el issue y lo cierre solo después de aportar evidencia vigente.

GitHub Issues es la fuente de verdad del estado diario. `tasks/plan.md` define la arquitectura y secuencia, `tasks/todo.md` los criterios estables y `tasks/github-tracker.json` la correspondencia exacta con milestones/issues.

## Controles minimos

Antes de publicar una rama:

```powershell
git diff --check
node scripts/verify-planning-baseline.mjs
node scripts/verify-documentation-coherence.mjs
```

GitHub Actions ejecuta base, frontend/contratos, Core PHP, Windows y legal según [ADR-0025](docs/decisions/0025-hosted-ci-with-budget-controls.md). La PR conserva la revisión y resolución de conversaciones y requiere `ci-required` en la revisión actual. Las actualizaciones de Dependabot siguen el mismo CI y revisión que las demás dependencias. Consultar la [guía de validación](docs/development/local-validation.md) para ejecutar la combinación completa.

No modificar `apps/core` manualmente ni ejecutar allí una actualización general de dependencias.

Cada interfaz futura debe incorporar su build, pruebas de componentes, E2E y accesibilidad antes de considerarse entregada; la entrega CLI actual no valida ninguna pantalla.

## Seguridad y datos

- Nunca confirmar `.env`, credenciales, tokens, claves privadas, volcados de bases de datos ni datos reales de pasajeros.
- Usar datos sinteticos o anonimizados en pruebas y evidencias.
- Reportar una vulnerabilidad de forma privada segun `SECURITY.md`.
- Toda dependencia o fragmento reutilizado exige procedencia, licencia y obligaciones registradas.
