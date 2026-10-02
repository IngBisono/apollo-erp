# Gates: auditoría de preparación previa a construcción

OWNS: GATES.preconstruction-readiness-audit.md

Scope: determinar qué decisiones, validaciones y artefactos faltan antes de iniciar la construcción de Apollo. La auditoría es de solo lectura respecto del plan y no autoriza implementación.

- [x] G1: inventariar las preguntas y decisiones abiertas vigentes en plan, especificaciones, ADR y checklist sin confundirlas con trabajo de implementación
  EVIDENCE: revisión de `decision-questions.md`, cuatro especificaciones de producto, nueve ADR, plan y checklist; se encontraron 54 preguntas modulares listadas, 8 ADR aceptados y ADR-0003 todavía propuesto.

- [x] G2: separar bloqueos previos al primer código, decisiones necesarias antes de cada módulo y asuntos aplazables después del MVP
  EVIDENCE: clasificación preparada en tres horizontes: P0 y fundamentos antes de construcción de negocio, P1 justo antes del módulo correspondiente y P2/funciones avanzadas después de validar el MVP.

- [x] G3: comprobar que plataforma, dominio, datos, seguridad, finanzas, migración, UX y operación tengan dueño, criterio de aceptación y dependencia identificables
  EVIDENCE: `tasks/todo.md` contiene 63 tareas y todas incluyen descripción, aceptación, verificación y dependencias válidas; aún faltan tamaño/archivos por tarea, criterios cuantitativos no funcionales, muestras/datos dorados y decisiones de propietario en varias preguntas.

- [x] G4: entregar una secuencia corta de decisiones y un veredicto honesto de preparación sin modificar el plan ni iniciar construcción
  EVIDENCE: veredicto preparado: apto para taller P0 y spikes controlados después de cerrarlo, no apto todavía para construir módulos de negocio; no se modificaron plan, ADR, especificaciones ni tareas.
