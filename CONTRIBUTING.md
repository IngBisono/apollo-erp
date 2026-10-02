# Contribuir a Apollo

Apollo todavia esta en preparacion de su linea base tecnica. Ningun cambio a este repositorio autoriza por si solo implementar, publicar o migrar datos de negocio.

## Flujo de trabajo

1. Seleccionar el issue unico de la tarea `APOLLO-*` y comprobar sus dependencias en `tasks/todo.md`.
2. Crear una rama corta desde `main` con el ID: `feat/APOLLO-xxx-descripcion`, `fix/APOLLO-xxx-descripcion`, `docs/APOLLO-xxx-descripcion`, `test/APOLLO-xxx-descripcion`, `chore/APOLLO-xxx-descripcion` o `security/APOLLO-xxx-descripcion`. Codex usa el prefijo obligatorio `codex/APOLLO-xxx-descripcion`.
3. Mantener cada commit enfocado, referenciar el ID/issue y usar un mensaje imperativo compatible con Conventional Commits.
4. No modificar el nucleo de AureusERP. Las extensiones de Apollo deben vivir en plugins, adaptadores o contratos propios.
5. Agregar pruebas proporcionales al riesgo y ejecutar las verificaciones del area afectada antes de abrir un pull request.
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

Cuando exista codigo ejecutable, el pull request tambien debe pasar formato, analisis estatico, tipos, pruebas unitarias, integracion, build, auditoria de dependencias y verificacion de licencias.

## Seguridad y datos

- Nunca confirmar `.env`, credenciales, tokens, claves privadas, volcados de bases de datos ni datos reales de pasajeros.
- Usar datos sinteticos o anonimizados en pruebas y evidencias.
- Reportar una vulnerabilidad de forma privada segun `SECURITY.md`.
- Toda dependencia o fragmento reutilizado exige procedencia, licencia y obligaciones registradas.
