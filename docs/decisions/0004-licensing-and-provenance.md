# ADR-0004: Licencias y procedencia de terceros

- Estado: Aceptado
- Fecha: 2026-09-24

## Contexto

Apollo se pretende comercializar. Los repositorios evaluados y los componentes de marketplace no comparten una única licencia.

## Decisión

Preferir MIT, Apache-2.0, BSD e ISC. Mantener SBOM, `THIRD_PARTY_NOTICES` y un ledger de procedencia por código o componente reutilizado. Revisar cada pieza de 21st.dev de forma individual.

ERPNext GPL-3.0 y Odoo/los add-ons de su ecosistema serán referencias salvo aprobación legal y técnica específica. No copiar medios, previews o descripciones de 21st.dev.

## Consecuencias

- La licencia permisiva no elimina obligaciones de conservar avisos.
- CI debe detectar licencias ausentes o bloqueadas.
- Una dependencia puede rechazarse aunque sea técnicamente atractiva.
- El modelo de licencia propio de Apollo debe decidirse antes del primer release externo.

## Fuentes

- https://github.com/aureuserp/aureuserp
- https://github.com/marmelab/atomic-crm
- https://github.com/voyant-travel/voyant
- https://github.com/frappe/erpnext
- https://github.com/odoo/odoo
- https://docs.21st.dev/terms
