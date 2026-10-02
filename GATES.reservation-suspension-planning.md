# Gates: suspensión de reservas pendiente de reprogramación

OWNS: GATES.reservation-suspension-planning.md, tasks/plan.md, tasks/todo.md, docs/product/reservations-business-rules.md, docs/product/finance-operating-model.md, docs/decisions/0006-reservation-aggregate-and-state-ownership.md

Scope: incorporar al diseño de Apollo la suspensión de una reserva completa pendiente de reprogramación. No implementa código, base de datos, interfaz ni automatizaciones.

- [x] G1: el plan, la especificación, el ADR y la tarea futura describen un mismo ciclo de suspensión, reprogramación y cancelación definitiva
  EVIDENCE: reconciliación textual verificada en `tasks/plan.md`, `tasks/todo.md`, la especificación de Reservaciones, el modelo financiero y ADR-0006; los estados y transiciones coinciden.

- [x] G2: suspender no exige motivo, cancelar sí; las rutas se agregan o eliminan mediante edición y no tienen un estado de suspensión propio
  EVIDENCE: comprobaciones de contenido confirmaron motivo opcional de suspensión, justificación obligatoria de cancelación, cancelación definitiva, rutas solo mediante edición y ausencia de suspensión por ruta.

- [x] G3: reservas suspendidas o canceladas quedan fuera de candidatos facturables sin borrar pagos, créditos, documentos ni trazabilidad existentes
  EVIDENCE: regla incorporada en Reservaciones, Finanzas, plan, ADR y APOLLO-072; el modelo financiero conserva la excepción para documentos o movimientos ya existentes.

- [x] G4: calendario, permisos, auditoría y escenarios de aceptación quedan cubiertos sin iniciar implementación
  EVIDENCE: calendario incluye acciones contextuales, matriz de permisos actualizada, 20 escenarios de Reservaciones y 22 de Finanzas consecutivos; los únicos archivos modificados son documentación, plan, checklist y este ledger, y el estado sigue siendo `implementación no iniciada`.
