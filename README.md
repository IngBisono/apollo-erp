# Apollo

Apollo es el nombre provisional del nuevo ERP turístico de Alcega Travel. El objetivo es construir una plataforma modular para reservaciones, operaciones, CRM, proveedores, ventas B2B/B2C y finanzas, con capacidad de comercializarse posteriormente a otros tour operadores.

## Estado actual

El proyecto está en fase de planificación y preparación de la línea base técnica. Los repositorios Git local y remoto privado ya existen, pero todavía no se ha iniciado la implementación de módulos de negocio.

## Documentos principales

- [Plan maestro](tasks/plan.md)
- [Checklist ejecutable](tasks/todo.md)
- [Preguntas de dirección del producto](docs/product/decision-questions.md)
- [Modelo operativo de Comercial/Ventas y CRM turístico](docs/product/commercial-crm-operating-model.md)
- [Reglas de negocio de Reservaciones](docs/product/reservations-business-rules.md)
- [Reglas de negocio de Operaciones y PWA](docs/product/operations-business-rules.md)
- [Referencias de frontend](docs/design/frontend-reference-research.md)
- [Decisiones de arquitectura](docs/decisions/)
- [Entorno local y remediación del baseline](docs/development/local-environment.md)

## Decisión técnica resumida

- Núcleo ERP: AureusERP, extendido mediante plugins/add-ons y una capa anticorrupción de Apollo.
- Dominio turístico: módulos propios de Apollo. Voyant queda excluido del código y de las dependencias del MVP porque su repositorio no pudo verificarse.
- Línea base: AureusERP fijado al commit `070cacc4ec39939ac3ddbf3f62cbad8bbd0000a9`; las actualizaciones entran únicamente mediante revisión de compatibilidad.
- Frontend operativo: React + TypeScript, separado mediante una API versionada y contratos OpenAPI.
- Administración/finanzas: Filament puede mantenerse inicialmente donde reduzca costo y riesgo.
- CRM: ocho módulos propios —captura, cuentas 360°, oportunidades, actividades, cotización, aprobaciones, traspaso y analítica— construidos con patrones/componentes seleccionados de Atomic CRM; Krayin sirve como referencia funcional.
- Flujo comercial: una oportunidad y una cotización no son reservas; Reservaciones acepta un traspaso validado e idempotente antes de crear la reserva.
- B2C: Bagisto queda reservado para una fase posterior, conectado por API y sin duplicar contabilidad ni datos maestros.
- Diseño: sistema neutral basado en tokens; la identidad visual definitiva queda aplazada.
- Componentes e iconos: uso selectivo de 21st.dev con revisión de licencia, accesibilidad y procedencia por componente.
- Operaciones: servicio operativo → misión → paradas → asignaciones/eventos; despacho manual auditable antes de optimización asistida.
- Choferes: PWA web instalable y de mínimo privilegio en el MVP; una app híbrida/nativa solo se evaluará si el GPS continuo en segundo plano resulta indispensable.

ERPNext y Odoo permanecen como referencias funcionales y visuales por decisión arquitectónica. La política permite dependencias LGPL y MPL controladas, pero no autoriza adoptar automáticamente un sistema completo ni un add-on sin revisar su licencia exacta, procedencia y obligaciones de distribución.
