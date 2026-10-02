# Gates: integración del modelo de Finanzas al plan de Apollo

OWNS: tasks/plan.md, tasks/todo.md, docs/product/decision-questions.md, docs/product/finance-operating-model.md, GATES.finance-plan-integration.md

Scope: incorporar al plan maestro y al checklist ejecutable las recomendaciones aprobadas de `docs/product/finance-operating-model.md`, sin implementar ni ejecutar el ERP.

- [x] G1: el plan maestro incorpora los nueve espacios financieros, la arquitectura de un solo libro y los flujos turísticos críticos
  EVIDENCE: `tasks/plan.md` secciones 4, 6, 7, 10, 14 y 18; diez capacidades explícitas incluyendo localización, tres cortes verticales financieros nuevos y salida reconciliada

- [x] G2: la fase financiera del checklist se descompone en tareas ordenadas con aceptación, verificación y dependencias explícitas
  EVIDENCE: `tasks/todo.md` APOLLO-070 a APOLLO-080; validación local confirmó 11 tareas, IDs únicos, campos completos y dependencias existentes

- [x] G3: las decisiones financieras todavía abiertas quedan centralizadas y priorizadas sin presentarse como decisiones ya tomadas
  EVIDENCE: `docs/product/decision-questions.md` F1-F18 y P0 existentes; validación local confirmó secuencia completa sin duplicar el estatus de decisión

- [x] G4: las fases posteriores dependen de las nuevas tareas correctas y Travel Easy conserva su condición de fuente oficial hasta el corte aprobado
  EVIDENCE: B2C renumerado a APOLLO-090/091, migración a APOLLO-100/102 y producto a APOLLO-110/112; checkpoint financiero conserva Travel Easy como fuente oficial hasta migración aprobada/reconciliada/reversible

- [x] G5: la reconciliación final confirma que solo se modificó documentación de planificación y que no se inició implementación
  EVIDENCE: validación final 2026-09-25 confirmó 63 tareas totales, 11 financieras, 18 preguntas financieras, dependencias existentes, ausencia de conflictos e IDs antiguos; archivos recientes limitados a plan, checklist, preguntas, modelo y ledger
