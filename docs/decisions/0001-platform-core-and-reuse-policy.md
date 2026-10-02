# ADR-0001: Núcleo de plataforma y política de reutilización

- Estado: Aceptado
- Fecha: 2026-09-24
- Actualización: la evaluación de Voyant y el pin de AureusERP quedaron resueltos por ADR-0010 el 2026-10-02.

## Contexto

Apollo debe reducir desarrollo desde cero, permitir comercialización y cubrir un dominio turístico que los ERP genéricos no modelan correctamente.

## Decisión

Usar AureusERP como núcleo ERP/financiero y construir módulos Apollo mediante plugins/add-ons. Atomic CRM aportará patrones/componentes frontend seleccionados. Krayin y Bagisto son referencias o piezas posteriores. Voyant fue evaluado y queda excluido del código y de las dependencias del MVP conforme a ADR-0010.

ERPNext y Odoo se usarán como referencias funcionales/visuales por defecto, no como fuentes de código para Apollo.

## Consecuencias

- Se conserva inversión en funciones ERP maduras.
- Apollo mantiene un solo sistema de registro por entidad.
- Deben fijarse commits y mantener un registro de procedencia; el pin inicial de AureusERP se define en ADR-0010.
- Los upgrades de upstream requieren pruebas de compatibilidad y revisión de diffs.
- Un parche al núcleo exige un ADR adicional y un plan de mantenimiento.

## Fuentes

- https://github.com/aureuserp/aureuserp
- https://github.com/marmelab/atomic-crm
- `ADR-0010`: resultado verificable del spike de plataforma y disposición de Voyant
- https://github.com/krayin/laravel-crm
- https://github.com/bagisto/bagisto
