# ADR-0001: Núcleo de plataforma y política de reutilización

- Estado: Aceptado
- Fecha: 2026-09-24

## Contexto

Apollo debe reducir desarrollo desde cero, permitir comercialización y cubrir un dominio turístico que los ERP genéricos no modelan correctamente.

## Decisión

Usar AureusERP como núcleo ERP/financiero y construir módulos Apollo mediante plugins/add-ons. Atomic CRM aportará patrones/componentes frontend seleccionados. Krayin y Bagisto son referencias o piezas posteriores. Voyant será auditado como acelerador Apache-2.0 de dominio turístico, sin convertirse automáticamente en un segundo backend.

ERPNext y Odoo se usarán como referencias funcionales/visuales por defecto, no como fuentes de código para Apollo.

## Consecuencias

- Se conserva inversión en funciones ERP maduras.
- Apollo mantiene un solo sistema de registro por entidad.
- Deben fijarse commits y mantener un registro de procedencia.
- Los upgrades de upstream requieren pruebas de compatibilidad y revisión de diffs.
- Un parche al núcleo exige un ADR adicional y un plan de mantenimiento.

## Fuentes

- https://github.com/aureuserp/aureuserp
- https://github.com/marmelab/atomic-crm
- https://github.com/voyant-travel/voyant
- https://github.com/krayin/laravel-crm
- https://github.com/bagisto/bagisto
