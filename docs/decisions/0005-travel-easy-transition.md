# ADR-0005: Transición controlada desde Travel Easy

- Estado: Aceptado
- Fecha: 2026-09-24

## Contexto

Travel Easy contiene la operación vigente. Sus datos y fuentes heredadas presentan ausencia de IDs estables, posibles inconsistencias y diferencias de zona horaria. Reemplazarlo de golpe pondría en riesgo servicios y facturación.

## Decisión

Travel Easy permanece como fuente oficial durante el desarrollo. La integración inicial es de solo lectura. La migración usa IDs estables cuando existan y fingerprints temporales compuestos cuando no, con revisión humana de colisiones.

Antes del cutover se realizarán dry runs repetibles, un piloto paralelo de 2–3 días, reconciliación operativa/financiera y un simulacro de rollback. La escritura hacia Travel Easy o el cambio de fuente requiere aprobación explícita.

## Consecuencias

- Habrá un periodo de operación paralela y costo de reconciliación.
- Se evita automatizar errores silenciosos.
- La zona horaria de negocio se fija en `America/Santo_Domingo`.
- Los servicios privados, capacidades, equipaje, vuelos y proveedores autorizados se conservan como restricciones de migración.
