# ADR-0014: Seguimiento de ejecución mediante GitHub

- Estado: Aceptado
- Fecha: 2026-10-02

## Contexto

El plan maestro y las especificaciones explican alcance y decisiones, pero no muestran con suficiente claridad qué trabajo está abierto, activo, bloqueado o terminado. El propietario pidió gobernanza visible sobre progreso, cambios y versiones.

## Decisión

GitHub será la fuente operativa de seguimiento de Apollo:

- cada tarea `APOLLO-*` tendrá exactamente un issue;
- cada issue conservará objetivo, aceptación, verificación y dependencias;
- los milestones agruparán fases o entregas verificables, sin inventar fechas;
- una rama, commit o pull request referenciará su issue;
- un issue solo se cerrará cuando su evidencia de aceptación esté disponible;
- `tasks/plan.md` conservará arquitectura, secuencia y riesgos;
- `tasks/todo.md` conservará la especificación detallada, mientras GitHub será la fuente de estado diario;
- `tasks/github-tracker.json` mantendrá la correspondencia estable entre identificador, milestone e issue remoto.

El trabajo activo debe limitarse a uno o pocos issues coherentes. Los bloqueos se registran en el issue afectado, no se ocultan cambiando su descripción histórica.

## Consecuencias

- El estado de una casilla Markdown no sustituye el estado del issue remoto.
- Las decisiones arquitectónicas continúan en ADR; un issue enlaza la decisión pero no la reemplaza.
- Los milestones sin fecha son válidos hasta que el propietario apruebe un calendario.
- Los cierres históricos de preparación también se registrarán para mantener trazabilidad desde el inicio del repositorio.
