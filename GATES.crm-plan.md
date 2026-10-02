# Gates: integración del CRM Comercial/Ventas en el plan de Apollo

OWNS: tasks/plan.md, tasks/todo.md, docs/product/commercial-crm-operating-model.md, docs/product/decision-questions.md, docs/decisions/0009-commercial-opportunity-quote-handoff.md, README.md, AGENTS.md, GATES.crm-plan.md

Scope: incorporar al plan aprobado los ocho módulos del CRM turístico, sus límites con Reservaciones y Finanzas, su secuencia de entrega y las decisiones aún pendientes, sin iniciar implementación.

- [x] G1: el plan maestro refleja el mapa comercial completo, su flujo vertical y la fase comercial ordenada
  EVIDENCE: Medición final 2026-09-24: 8/8 módulos aparecen en el mapa y en Fase 5; Corte 7 recorre consulta, cotización, aceptación, traspaso y creación idempotente.

- [x] G2: el backlog descompone cada módulo comercial con dependencias, aceptación, verificación y checkpoint propio
  EVIDENCE: APOLLO-060 a APOLLO-067 están presentes con los cuatro campos; 54 IDs totales son únicos, 0 referencias son desconocidas y el checkpoint enlaza 18 escenarios.

- [x] G3: la decisión de dominio oportunidad-cotización-traspaso está aceptada en un ADR y la especificación comercial figura aprobada para planificación
  EVIDENCE: ADR-0009 registra Estado Aceptado y la especificación comercial declara aprobado para planificación; implementación no iniciada.

- [x] G4: README, reglas permanentes y preguntas de producto reflejan los límites, riesgos y decisiones pendientes del CRM
  EVIDENCE: README enlaza la especificación; AGENTS conserva 8 guardas comerciales; decision-questions contiene C1-C13 sin duplicados.

- [x] G5: la documentación final conserva la fase de planificación, no introduce implementación y no contiene IDs, dependencias o enlaces locales inconsistentes
  EVIDENCE: Verificación final 2026-09-24: plan sigue en planificación, backlog sigue no iniciado, 0 IDs duplicados, 0 referencias de tarea desconocidas, 0 enlaces Markdown locales rotos y fences balanceados.
