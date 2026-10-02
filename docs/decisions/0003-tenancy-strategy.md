# ADR-0003: Estrategia inicial de tenancy

- Estado: Propuesto, requiere respuesta P0
- Fecha: 2026-09-24

## Contexto

Apollo iniciará con Alcega Travel, pero debe comercializarse a otros operadores sin fuga de datos ni personalizaciones inmantenibles.

## Propuesta

Usar un código único y configuración por operador, con despliegue o base de datos dedicada por operador durante la primera etapa comercial. Mantener el dominio tenant-aware para permitir una plataforma compartida más adelante.

## Razón

El aislamiento físico inicial reduce riesgo y simplifica backups, restauración y cumplimiento. Una base compartida solo se adoptará cuando existan pruebas automáticas de aislamiento, observabilidad suficiente y una necesidad comercial clara.

## Consecuencias

- Mayor costo operativo por tenant al comienzo.
- Menor radio de impacto y migraciones más controlables.
- Se necesita automatizar aprovisionamiento y upgrades antes de escalar.
- La decisión final depende del modelo de precio y del número previsto de operadores.
