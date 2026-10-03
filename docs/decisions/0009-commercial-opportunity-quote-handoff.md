# ADR-0009: Oportunidad, cotización y traspaso comercial

- Estado: Aceptado
- Fecha: 2026-09-24

## Contexto

Comercial/Ventas necesita captar solicitudes B2B y B2C, cotizar servicios turísticos, negociar excepciones y transferir ventas cerradas a Reservaciones. Tratar la oportunidad, la cotización y la reserva como el mismo registro confundiría disponibilidad con compromiso, permitiría reservas incompletas y duplicaría datos que pertenecen a Reservaciones, Operaciones o Finanzas.

Una agencia activa también puede enviar una necesidad suficientemente definida para abrir una oportunidad sin pasar por un lead artificial. A la vez, las cotizaciones pueden cambiar varias veces, contener alternativas y requerir factibilidad o aprobación antes de ser aceptadas.

## Decisión

- El flujo canónico es `Lead opcional → Oportunidad → Requerimiento turístico → Cotización versionada → Aceptación → Traspaso comercial → Reserva`.
- El lead es opcional: una agencia activa con demanda clara puede originar directamente una oportunidad.
- La oportunidad representa intención comercial y nunca equivale a una reserva.
- Emitir una cotización congela su versión, opciones, precio, moneda, vigencia, condiciones y supuestos; cualquier cambio crea una versión nueva.
- Solo una versión y opción puede quedar aceptada como base del traspaso.
- La disponibilidad comercial se registra separadamente como no verificada, indicativa, verificada, retenida hasta una fecha o agotada. Una cotización no retiene capacidad salvo que exista un mecanismo explícito.
- Si no existe tarifa autorizada o el servicio es especial, Comercial abre una solicitud de factibilidad y no inventa un precio ni confirma disponibilidad.
- Esta regla comercial no bloquea la excepción operativa de Reservaciones para una solicitud manual urgente: después de una advertencia y confirmación adicional, puede crear la reserva con importe vacío, estado `tarifa pendiente` y factibilidad enlazada. La excepción no autoriza a Comercial a emitir una cotización sin precio aprobado ni inventa un valor.
- Descuentos, margen, crédito, gratuidad y condiciones fuera de política usan aprobaciones auditables sin modificar directamente la reserva o la contabilidad.
- La aceptación formal crea un expediente de traspaso. Reservaciones puede aceptarlo o devolverlo con motivos estructurados.
- Cada reserva solo se crea después de la aceptación de Reservaciones y del cumplimiento de sus datos mínimos, incluido el titular principal obligatorio. La conversión es idempotente, incluso cuando una venta de grupo produce varios traspasos vinculados.
- Después del traspaso, Comercial consulta proyecciones autorizadas y de solo lectura; no modifica directamente reservas, estados operativos, pagos, crédito, facturas o reembolsos.
- Personas, empresas/agencias y contactos se conservan como datos canónicos compartidos; CRM añade el perfil comercial sin duplicarlos.

## Alternativas consideradas

### Convertir una cotización aceptada directamente en reserva

- Reduce un paso aparente.
- Permite crear reservas incompletas, omite la validación de Reservaciones y confunde aceptación comercial con capacidad confirmada.
- Rechazada.

### Exigir Lead para toda solicitud

- Uniforma el pipeline.
- Añade trabajo artificial para agencias activas que ya envían una demanda definida e infla las métricas de captación.
- Rechazada.

### Permitir que CRM edite reservas y datos financieros

- Parece simplificar la interfaz.
- Rompe la propiedad de datos, duplica reglas y debilita permisos, auditoría e idempotencia.
- Rechazada.

## Consecuencias

- CRM necesita modelos propios para oportunidad, requerimiento turístico, versión/opción de cotización, aprobación, factibilidad y traspaso.
- Reservaciones necesita un contrato explícito para validar, devolver, aceptar y convertir el traspaso.
- Los reportes deben distinguir cotizado, aceptado, reservado, facturado y cobrado.
- Las integraciones usan contratos/eventos y proyecciones mínimas; no acceso directo entre tablas de módulos.
- La interfaz debe hacer visible qué información es indicativa, aprobada, aceptada o convertida.
- La bandeja de tarifas pendientes debe separar con claridad una reserva confirmada para no retrasar el servicio de un precio todavía no autorizado; el importe finalmente acordado se congela en una nueva revisión auditable de la reserva.

## Especificación relacionada

- `docs/product/commercial-crm-operating-model.md`
- `docs/product/reservations-business-rules.md`
