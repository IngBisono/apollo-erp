# Seguimiento de ejecución en GitHub

Estado: política aprobada para la preconstrucción y el desarrollo de Apollo.

## Fuentes de verdad

- `tasks/plan.md`: arquitectura, alcance, secuencia, riesgos y definición de fases.
- `tasks/todo.md`: especificación estable de cada tarea `APOLLO-*`, con aceptación, verificación y dependencias.
- GitHub Issues: estado operativo diario, conversación, bloqueos y evidencia de cierre.
- GitHub Milestones: agrupación por entrega o fase, sin fechas inventadas.
- `tasks/github-tracker.json`: correspondencia auditable entre tarea, milestone e issue remoto.

Una tarea aparece exactamente una vez en GitHub. No se crean issues paralelos para representar subtareas informales; si una tarea necesita dividirse, primero se actualizan el catálogo y el manifiesto en un pull request.

## Milestones

| Clave | Milestone | Resultado agrupado |
| --- | --- | --- |
| M0 | Preconstrucción y arquitectura | Decisiones, gobernanza, spikes y límites técnicos |
| M1 | Plataforma segura | Identidad, aislamiento, API, diseño, validación local y observabilidad |
| M2 | Corte vertical de llegada | Primera llegada verificable de extremo a extremo |
| M3 | Reservaciones y catálogo | Catálogo turístico, tarifas, reservas y voucher |
| M4 | Operaciones internas | Coordinación, asignación, costos, incidencias y control |
| M5 | CRM y ventas | Cuenta 360°, pipeline, cotización y traspaso |
| M6 | Finanzas del MVP | Libro único, facturación, CxC, CxP, tesorería y gastos |
| M7 | Portales y movilidad | Portal B2B, PWA de choferes y venta directa B2C |
| M8 | Finanzas avanzadas y cumplimiento | e-CF, presupuesto, nómina y cierre avanzado |
| M9 | Migración y lanzamiento Alcega | Importación, piloto, reconciliación y cutover reversible |
| M10 | Producto comercial multioperador | Onboarding, operación y release comercial |

Los milestones se crean sin fecha objetivo hasta que el propietario apruebe un calendario realista. Una fecha de GitHub nunca sustituye una dependencia o un gate.

Desde el 2026-10-23, M1 mantiene sus seis issues y se organiza en los tres frentes
y checkpoints de [su plan de cierre](m1-delivery-plan.md). CP1 consolida, CP2 acepta
cada entregable y CP3 verifica la combinación final. Las casillas de cada issue
muestran progreso; no se crean issues o milestones por cada capa o prueba. M2
solo empieza tras la aceptación completa de M1.

## Ciclo de una tarea

1. Confirmar que el ID existe en `tasks/todo.md` y que sus dependencias permiten iniciarla.
2. Abrir o seleccionar el issue único del manifiesto.
3. Mover el estado mediante el propio issue y explicar cualquier bloqueo con evidencia.
4. Crear una rama corta. Para trabajo de Codex se usa `codex/APOLLO-xxx-descripcion`; para otros colaboradores se admiten los prefijos documentados en `CONTRIBUTING.md`.
5. Referenciar `APOLLO-xxx` y `#numero` en commits y pull requests.
6. Cerrar el issue solo cuando sus criterios de aceptación y verificación tengan evidencia vigente.

Un issue cerrado históricamente puede representar una decisión o una tarea de preconstrucción ya completada. Su cuerpo debe conservar el criterio original y el comentario de cierre debe señalar el ADR, documento o verificación que lo prueba.

## Estados, dependencias y bloqueos

- `open`: pendiente, lista o en curso; el cuerpo/comentarios explican cuál de esos casos aplica.
- `closed`: terminado y verificado, o descartado mediante una decisión explícita que queda enlazada.
- Las dependencias se expresan con IDs `APOLLO-*`; no se ocultan dentro de conversaciones.
- Un bloqueo incluye causa, evidencia y condición mínima de desbloqueo.
- La prioridad y el orden se gobiernan por milestone, dependencias y decisiones del propietario, no por fechas ficticias.

## Pull requests y evidencia

Cada pull request debe:

- enlazar el issue activo y usar `Closes #numero` cuando corresponda;
- describir alcance, exclusiones, riesgos y reversibilidad;
- registrar pruebas realmente ejecutadas y sus resultados;
- actualizar ADR, documentación, SBOM, avisos o procedencia cuando aplique;
- mantener los cambios enfocados y no mezclar tareas independientes.

El cierre de un issue funcional exige las verificaciones proporcionales al riesgo definidas en el repositorio. Una casilla marcada sin salida observable no constituye evidencia.

## Seguridad y privacidad

- No copiar datos reales de pasajeros, agencias, proveedores, facturas, bancos o credenciales a issues, comentarios, ramas o artefactos.
- Usar ejemplos sintéticos o anonimizados.
- No publicar secretos, URLs firmadas, volcados ni capturas con información confidencial.
- Las vulnerabilidades se reportan por el canal privado descrito en `SECURITY.md`, no en un issue público o de proyecto.

## Reconciliación

La validación local previa al push realiza dos comprobaciones distintas:

1. valida localmente que todos los IDs de `tasks/todo.md` estén mapeados una sola vez, que los milestones del manifiesto sean válidos y que los enlaces pertenezcan a `IngBisono/apollo-erp`;
2. consulta la API de GitHub con autenticación local de lectura (`GITHUB_TOKEN` solo en el entorno del proceso) y confirma título, estado y milestone reales de cada issue, además del título de cada milestone publicado.

Usar el mínimo acceso de lectura necesario y no incluir el token en comandos publicados ni evidencias. Una divergencia remota falla la validación y debe reconciliarse mediante un pull request o una corrección explícita del tracker antes de continuar. Véase [validación local](../development/local-validation.md).

`main` conserva el ruleset activo [Apollo main protection](https://github.com/IngBisono/apollo-erp/rules/24605906), limitado a `refs/heads/main` y sin actores con bypass. Exige PR y conversaciones resueltas; bloquea borrado y force-push. Desde ADR-0023 (2026-10-29), Actions está desactivado y se retiran únicamente sus cuatro checks obligatorios. La revisión contrasta la evidencia local del commit final antes de integrar. Los informes de 2026-10-06 conservan la configuración histórica de M0.

Con una sola cuenta se requieren cero aprobaciones formales: el propietario no puede aprobar su propio PR. Esto no elimina la revisión del diff y los resultados antes de fusionar. No se agregaron usuarios ni permisos para resolver esta limitación. Véase [evidencia de cierre de M0](m0-verification-2026-10-06.md); cambiar este control requiere autorización explícita.
