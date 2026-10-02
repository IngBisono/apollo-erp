# ADR-0003: Estrategia inicial de tenancy

- Estado: Aceptado
- Fecha: 2026-09-24
- Decisión ratificada por el propietario: 2026-10-02

## Contexto

Apollo iniciará con Alcega Travel, pero debe comercializarse a otros operadores sin fuga de datos ni personalizaciones inmantenibles.

## Decisión

Usar un código único y configuración por operador, con despliegue o base de datos dedicada por operador durante la primera etapa comercial. Mantener el dominio tenant-aware para permitir una plataforma compartida más adelante.

## Razón

El aislamiento físico inicial reduce riesgo y simplifica backups, restauración y cumplimiento. Una base compartida solo se adoptará cuando existan pruebas automáticas de aislamiento, observabilidad suficiente y una necesidad comercial clara.

## Consecuencias

- Mayor costo operativo por tenant al comienzo.
- Menor radio de impacto y migraciones más controlables.
- Se necesita automatizar aprovisionamiento y upgrades antes de escalar.
- El paso a una base compartida requerirá un ADR posterior, pruebas negativas de aislamiento, estrategia de migración y una necesidad comercial demostrada.
