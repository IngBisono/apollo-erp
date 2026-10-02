# Gates: modelo operativo de Finanzas para Apollo

OWNS: GATES.finance-research.md, docs/product/finance-operating-model.md

Scope: verificar las funciones reales de Finanzas en Trello y diseñar una propuesta financiera turística integrada con Apollo mediante patrones open source, sin iniciar implementación ni modificar el plan maestro.

- [x] G1: las responsabilidades verificadas en Trello y los requisitos añadidos por el usuario quedan separados y trazables
  EVIDENCE: `docs/product/finance-operating-model.md`, secciones 1 y 4; tablero, lista y tarjeta verificados en modo lectura, con 11 responsabilidades diferenciadas de presupuesto/pronóstico solicitados por el usuario

- [x] G2: la comparación de sistemas open source usa fuentes primarias vigentes, identifica licencia y distingue reutilización de referencia
  EVIDENCE: `docs/product/finance-operating-model.md`, sección 15; fuentes oficiales de AureusERP, Voyant, OFBiz, ERPNext, Odoo, Dolibarr, Bigcapital, Akaunting y DGII consultadas el 2026-09-25

- [x] G3: la propuesta cubre facturación, cuentas por cobrar y pagar, caja/bancos, conciliación, ingresos/gastos, presupuestos, flujo de efectivo, nómina, fiscalidad y reportes sin crear un segundo libro contable
  EVIDENCE: `docs/product/finance-operating-model.md`, secciones 2, 3, 6-10, 14 y 16; validación local de cobertura y regla de único motor contable completada

- [x] G4: los flujos financieros turísticos delimitan Reservaciones, Operaciones, Comercial y Finanzas con estados, aprobaciones, idempotencia y auditoría
  EVIDENCE: `docs/product/finance-operating-model.md`, secciones 4-8, 10-11 y 13; incluye B2B/B2C, no-show, go-show, cancelación, costos externalizados y conciliación

- [x] G5: el modelo incluye pantallas, métricas, roles, automatizaciones, excepciones, escenarios de aceptación y preguntas pendientes suficientes para una aprobación posterior
  EVIDENCE: `docs/product/finance-operating-model.md`, secciones 11-14 y 17-20; 20 escenarios de aceptación y 18 preguntas de decisión

- [x] G6: el informe final reconcilia la solicitud actual y reporta gates cumplidos, pendientes y abandonados
  EVIDENCE: reconciliación final 2026-09-25: Trello leído sin cambios; investigación primaria completada; propuesta creada; `tasks/plan.md` y `tasks/todo.md` no fueron editados; implementación no iniciada; 6/6 gates cumplidos, 0 pendientes y 0 abandonados
