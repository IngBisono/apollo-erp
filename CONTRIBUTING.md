# Contribuir a Apollo

Apollo ha iniciado su desarrollo local autorizado, comenzando por APOLLO-011. Esto no autoriza publicar a produccion ni migrar datos reales de negocio.

## Flujo de trabajo

1. Seleccionar el issue unico de la tarea `APOLLO-*` y comprobar sus dependencias en `tasks/todo.md`.
2. Crear una rama corta desde `main` con el ID: `feat/APOLLO-xxx-descripcion`, `fix/APOLLO-xxx-descripcion`, `docs/APOLLO-xxx-descripcion`, `test/APOLLO-xxx-descripcion`, `chore/APOLLO-xxx-descripcion` o `security/APOLLO-xxx-descripcion`. Codex usa el prefijo obligatorio `codex/APOLLO-xxx-descripcion`.
3. Mantener cada commit enfocado, referenciar el ID/issue y usar un mensaje imperativo compatible con Conventional Commits.
4. No modificar el nucleo de AureusERP. Las extensiones de Apollo deben vivir en plugins, adaptadores o contratos propios.
5. Agregar pruebas proporcionales al riesgo y pasar todos los filtros locales aplicables antes de hacer push; registrar comandos, resultados y revisión exacta según `docs/development/local-validation.md`.
6. Documentar decisiones arquitectonicas o incompatibilidades relevantes mediante un ADR.
7. Abrir un pull request que enlace el issue y lo cierre solo después de aportar evidencia vigente.

GitHub Issues es la fuente de verdad del estado diario. `tasks/plan.md` define la arquitectura y secuencia, `tasks/todo.md` los criterios estables y `tasks/github-tracker.json` la correspondencia exacta con milestones/issues.

## Controles minimos

Antes de publicar una rama:

```powershell
git diff --check
node scripts/verify-planning-baseline.mjs
node scripts/verify-documentation-coherence.mjs
node scripts/verify-github-tracker.mjs
```

GitHub Actions está desactivado por ADR-0023. La [guía de validación local](docs/development/local-validation.md) conserva los controles de base, frontend/contratos, PHP, integración, Windows/Linux, E2E y licencias. Un filtro aplicable fallido o pendiente impide publicar el incremento como validado; no se simulan checks exitosos. La PR conserva la revisión y resolución de conversaciones.

Para la base PHP ejecutar ademas los comandos de `docs/development/core-foundation.md`: integridad del upstream, pruebas Node, sintaxis, Pint, PHPStan, arranque, auditoria Composer e integracion PostgreSQL. No modificar `apps/core` manualmente ni ejecutar alli una actualizacion general de dependencias.

Cada interfaz futura debe incorporar su build, pruebas de componentes, E2E y accesibilidad antes de considerarse entregada; la entrega CLI actual no valida ninguna pantalla.

## Seguridad y datos

- Nunca confirmar `.env`, credenciales, tokens, claves privadas, volcados de bases de datos ni datos reales de pasajeros.
- Usar datos sinteticos o anonimizados en pruebas y evidencias.
- Reportar una vulnerabilidad de forma privada segun `SECURITY.md`.
- Toda dependencia o fragmento reutilizado exige procedencia, licencia y obligaciones registradas.
