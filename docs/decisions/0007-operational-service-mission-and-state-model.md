# ADR-0007: Servicio operativo, misión y estados separados

- Estado: Aceptado
- Fecha: 2026-09-24

## Contexto

Una reserva comercial no es la unidad adecuada para coordinar transporte. Una misma reserva puede contener varias rutas; varios servicios compartidos pueden viajar juntos; una excursión puede incluir transporte del proveedor; y los estados de planificación, ejecución, riesgo y confirmación externa evolucionan de forma independiente.

Usar la reserva como viaje, o un único campo de estado, mezclaría responsabilidades, dificultaría la agrupación y permitiría que Operaciones modificara información comercial.

## Decisión

- Una ruta o servicio reservado origina un **servicio operativo** enlazado.
- Una **misión** es la unidad despachable y puede ejecutar uno o varios servicios compatibles.
- Una misión contiene **paradas ordenadas** y asignaciones de chofer, vehículo y/o proveedor.
- Los privados tienen misión exclusiva; los compartidos solo se agrupan tras restricciones duras y aprobación humana.
- Una excursión con transporte incluido por el proveedor no recibe recursos internos ficticios.
- Planificación, ejecución, riesgo y confirmación de proveedor son máquinas/proyecciones de estado separadas.
- `Go-show` se modela como origen de excepción y flujo de regularización; su ejecución conserva los estados reales.
- Todo cambio crítico genera un evento auditable; recomponer una misión no modifica silenciosamente la reserva.
- Las sugerencias de agrupación/asignación explican restricciones y puntaje. La automatización sin aprobación humana queda fuera hasta una decisión posterior basada en evidencia.

## Alternativas consideradas

### Usar una reserva como misión

- Reduce entidades al inicio.
- No representa varias rutas, agrupaciones compartidas, reposicionamientos ni cambios de recurso sin contaminar la venta.
- Rechazada por acoplar el contrato comercial a la ejecución.

### Un módulo separado por planificación, despacho y seguimiento

- Puede simplificar cada pantalla.
- Duplicaría servicios, estados e historial entre sistemas.
- Rechazada: se usarán espacios de trabajo dentro de un mismo contexto de Operaciones.

### Optimización automática desde el primer release

- Podría reducir trabajo manual si las reglas fueran completas.
- Las compatibilidades, costos y excepciones de Alcega todavía necesitan parametrización y evidencia.
- Rechazada para el MVP; primero se construye despacho manual auditable y luego recomendaciones asistidas.

## Consecuencias

- El dominio necesita identidades y contratos separados para reserva, servicio, misión, parada, asignación y evento.
- La UI puede proyectar estados simples sin perder eventos detallados.
- Costos y desempeño pueden medirse por misión y distribuirse a reservas explícitamente.
- Se requieren control optimista de concurrencia, idempotencia y pruebas de doble asignación.
- Los adaptadores de optimización pueden cambiar sin alterar el modelo operacional.

## Especificación relacionada

- `docs/product/operations-business-rules.md`
- `docs/product/reservations-business-rules.md`

