# ADR-0004: Licencias y procedencia de terceros

- Estado: Aceptado
- Fecha: 2026-09-24
- Actualización: allowlist ampliada el 2026-10-02 por decisión del propietario.

## Contexto

Apollo se pretende comercializar. Los repositorios evaluados y los componentes de marketplace no comparten una única licencia.

## Decisión

Preferir MIT, Apache-2.0, BSD e ISC. Se permiten también `LGPL-2.1-only`, `LGPL-2.1-or-later`, `LGPL-3.0-only`, `LGPL-3.0-or-later` y `MPL-2.0` bajo revisión de cumplimiento por dependencia o archivo. Mantener SBOM, `THIRD_PARTY_NOTICES` y un ledger de procedencia por código o componente reutilizado. Revisar cada pieza de 21st.dev de forma individual.

Las dependencias LGPL se consumirán sin incorporar su código al núcleo propietario cuando sea técnicamente posible, conservando licencia, avisos, mecanismo de reemplazo/re-enlace y cualquier obligación de distribución aplicable. Los archivos MPL modificados conservarán MPL y su código fuente correspondiente deberá estar disponible en la forma exigida por la licencia. Mezclar código copyleft dentro de un archivo propietario requiere revisión legal específica.

GPL, AGPL, SSPL, BSL, licencias desconocidas o sin texto verificable quedan bloqueadas para incorporación por defecto. Odoo y sus add-ons continúan como referencia por decisión arquitectónica y porque cada add-on puede tener una licencia distinta, aunque LGPL esté ahora en la allowlist. ERPNext permanece como referencia salvo aprobación legal y técnica específica. No copiar medios, previews o descripciones de 21st.dev.

## Consecuencias

- La licencia permisiva no elimina obligaciones de conservar avisos.
- CI debe detectar licencias ausentes o bloqueadas.
- CI debe diferenciar una dependencia LGPL/MPL sin modificar de un archivo copyleft modificado y exigir el aviso o fuente correspondiente.
- Una dependencia puede rechazarse aunque sea técnicamente atractiva.
- Apollo permanece propietario conforme a ADR-0013; las licencias de terceros no cambian por sí solas esa decisión, pero sus obligaciones sí deben cumplirse.

## Fuentes

- https://github.com/aureuserp/aureuserp
- https://github.com/marmelab/atomic-crm
- `ADR-0010`: Voyant no posee una fuente/licencia verificable disponible para el MVP
- `ADR-0013`: modelo propietario y distribución comercial de Apollo
- https://github.com/frappe/erpnext
- https://github.com/odoo/odoo
- https://docs.21st.dev/terms
