# Referencias de frontend para Apollo

Fecha de verificación: 2026-09-24

## Dirección recomendada

Apollo necesita una interfaz de trabajo densa y rápida, no una apariencia de landing page. La primera versión usará una paleta neutral, tokens semánticos y componentes accesibles. La identidad visual final se decidirá posteriormente sin cambiar los contratos ni las reglas del backend.

## Referencias útiles

### Atomic CRM

**Tomar:**

- organización por entidades;
- contactos/empresas con panel lateral y actividad;
- pipeline y tareas;
- arquitectura React con React Router, TanStack Query, React Hook Form, shadcn/ui, Radix y Tailwind;
- componentes mutables copiados al código propio y fáciles de reemplazar.

**No tomar automáticamente:**

- Supabase como backend paralelo;
- telemetría de producción;
- modelos CRM que no reflejen agencias, pasajeros y compradores separados.

Referencias:

- https://marmelab.com/atomic-crm/doc/developers/architecture-choices/
- https://marmelab.com/atomic-crm-demo/
- https://marmelab.com/atomic-crm/doc/developers/customizing/

### Voyant — excluido del MVP

El spike del 2026-10-01 no pudo verificar el repositorio, una revisión inmutable ni el archivo de licencia. Por ADR-0010 no se copiarán componentes, código, contratos ni interfaz de Voyant en el MVP. Los puntos siguientes se conservan únicamente como notas históricas de investigación independiente:

- reserva con comprador, viajeros e ítems separados;
- pagos, facturas, documentos, proveedores y actividad dentro de una reserva;
- estados de booking y back-office específico de turismo;
- lenguaje ubicuo para catálogo, precio, inventario y distribución.

**Restricción vigente:**

- no incorporarlo al grafo de dependencias ni presentarlo como código Apache-2.0 verificado;
- no desplegarlo junto a Aureus ni copiar su interfaz;
- reconsiderarlo solo con snapshot legalmente obtenido, commit, licencia, SBOM y pruebas aisladas.

Referencias:

- https://github.com/voyant-travel/voyant
- https://voyant.travel/help/en/categories/bookings

### Odoo CRM

**Tomar como referencia:**

- pipeline kanban con información esencial;
- próxima actividad visible y acciones rápidas;
- filtros guardados, agrupación y vistas coherentes;
- historial 360° de cliente y conexión oportunidad → cotización → factura.

**Evitar:**

- copiar código o estilos propietarios;
- reproducir la sobrecarga de módulos genéricos en pantallas operativas.

Referencia: https://www.odoo.com/app/crm-features

### ERPNext / Frappe Desk

**Tomar como referencia:**

- shell persistente con workspaces;
- lista rica con filtros, tags, orden y cambio de vista;
- alternancia entre reporte, calendario, Gantt y kanban;
- metadatos/timeline en formularios.

**Evitar:**

- generar automáticamente cada pantalla de alta frecuencia; el tablero operativo requiere diseño específico;
- copiar código GPL-3.0.

Referencias:

- https://docs.frappe.io/erpnext/project-views
- https://docs.frappe.io/erpnext/v13/user/manual/en/using-erpnext/to-do

### Krayin

**Tomar como referencia:**

- atributos configurables;
- pipeline administrable;
- módulos CRM simples y panel administrativo descriptivo.

**Evitar:**

- mantener un segundo CRM;
- mezclar Vue y React salvo que una pieza aislada justifique el costo.

Referencia: https://github.com/krayin/laravel-crm

### Bagisto

**Tomar como referencia:**

- separación entre storefront y admin;
- layout administrativo con sidebar, header, modal, flash y command palette;
- extensibilidad por paquetes y hooks de layout;
- futuro flujo de catálogo/checkout.

**Evitar:**

- introducir ecommerce antes de estabilizar el motor de precio y reserva;
- duplicar clientes, pagos, facturas o catálogo maestro.

Referencia: https://devdocs.bagisto.com/theme-development/understanding-layouts.html

## Política para 21st.dev

21st.dev es un registro de componentes de múltiples autores, no una biblioteca con una única licencia. Apollo podrá usar componentes e iconografía encontrados allí bajo estas condiciones:

1. registrar URL, autor, fecha, licencia y versión de cada pieza;
2. confirmar que permite modificación y uso comercial;
3. conservar avisos/atribución requeridos;
4. revisar dependencias, tamaño, accesibilidad y seguridad;
5. copiar la pieza aprobada al paquete `ui` y adaptarla a los tokens de Apollo;
6. no copiar previews, capturas, GIF, video, descripciones o recursos del marketplace;
7. no mezclar varias estéticas; cada componente debe encajar en el design system;
8. reemplazar o rechazar componentes que no cumplan WCAG 2.2 AA.

Referencias:

- https://21st.dev/
- https://docs.21st.dev/terms

## Sistema visual provisional

### Tokens

- fondos y superficies neutrales;
- texto principal y secundario con contraste AA;
- bordes discretos en vez de sombras excesivas;
- color de acento reemplazable;
- colores de estado reservados para información semántica;
- espaciado y radios centralizados.

### Patrones por área

| Área | Patrón principal | Complementos |
| --- | --- | --- |
| Operaciones diarias | Tabla/timeline densa | filtros persistentes, drawer de detalle, alertas |
| Reservaciones | Flujo por secciones con resumen fijo | validación contextual, cálculo explicable |
| CRM | Lista + ficha 360° + activity feed | kanban de oportunidades |
| Excursiones | Calendario/lista de salidas | disponibilidad y pickup |
| Incidencias/go-show | Cola priorizada | timeline inmutable e investigación |
| Finanzas | Tablas y formularios conservadores | drill-down, estados, conciliación |
| Configuración | Panel administrativo Filament | formularios y catálogos |

## Criterios para aprobar una pantalla

- La acción primaria es evidente y única.
- Los estados se entienden sin depender solo del color.
- Se puede completar el flujo con teclado.
- La información interna del proveedor no aparece en contextos externos.
- Existen estados loading, empty, error, success y permisos insuficientes.
- Funciona en 320 px, tablet y escritorio; las tablas tienen una estrategia móvil explícita.
- No hay errores en consola ni solicitudes fallidas inesperadas.
- El DOM y los nombres accesibles representan la intención.
- La vista se valida con usuarios reales de operaciones antes de declararla definitiva.
