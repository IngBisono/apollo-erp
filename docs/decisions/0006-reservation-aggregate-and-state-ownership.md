# ADR-0006: Agregado de reserva y propiedad de estados

- Estado: Aceptado
- Fecha: 2026-09-24
- Última revisión: 2026-09-27

## Contexto

El módulo debe soportar traslados con múltiples rutas, excursiones con reglas distintas, distintos canales comerciales, pagos e historial. Mezclar estos conceptos en un solo formulario o un solo campo de estado produciría errores de precio, permisos y auditoría.

## Decisión

Una reserva tiene una cabecera común y exactamente un tipo de detalle: traslado o excursión.

- El traslado contiene una o más rutas independientes y no necesariamente continuas.
- Cada ruta hereda titular y pasajeros, pero puede sobrescribirlos de forma explícita para su propio cálculo.
- Las rutas se agregan, modifican o eliminan únicamente al editar la reserva; no tienen un estado de suspensión individual.
- La excursión aplica disponibilidad, restricciones, turno y punto de recogida.
- Canal comercial, atribución del vendedor, condición de cobro, pagos, vigencia de la reserva, estado financiero y estado operativo son conceptos separados.
- La vigencia de la reserva distingue `Activa`, `Suspendida · pendiente de reprogramación` y `Cancelada`.
- Reservaciones puede suspender la reserva completa sin exigir motivo, reactivarla después de editar y revalidar sus nuevos datos, o cancelarla definitivamente con justificación obligatoria.
- Una reserva cancelada no se reactiva; una necesidad posterior produce una nueva reserva relacionada cuando corresponda.
- Operaciones es dueño de los estados de ejecución de los servicios y recibe los efectos de una suspensión, reactivación o cancelación mediante contratos/eventos auditados.
- Contabilidad es dueña del reembolso.
- Las reservas suspendidas o canceladas no generan nuevos candidatos facturables ni entran en consolidaciones, pero su cambio de vigencia no revierte automáticamente pagos, créditos, facturas ni documentos existentes.
- Restaurar una versión crea una revisión nueva; nunca reescribe el historial ni revierte efectos financieros/operativos ajenos.

## Consecuencias

- El modelo es más explícito y evita usar etiquetas como fuente de verdad.
- El frontend puede presentar un único módulo sin forzar iguales reglas para traslado y excursión.
- El precio de cada ruta puede depender de sus propios pasajeros.
- La suspensión sirve como pausa de la reserva completa antes de reprogramar; no convierte cada ruta en una máquina de estados independiente.
- Reactivar revalida fecha, disponibilidad, restricciones, tarifa y compatibilidad operativa y conserva la programación anterior en el historial.
- Los permisos deben comprobarse en los casos de uso y no solo ocultando botones.
- El historial necesita diffs estructurados y referencias a movimientos externos.

## Especificación relacionada

- `docs/product/reservations-business-rules.md`
