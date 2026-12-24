# ADR-0011: Alcance del MVP interno y secuencia de entrega

- Estado: Aceptado
- Fecha: 2026-10-02

## Contexto

Apollo debe reemplazar gradualmente procesos internos de Alcega Travel y luego convertirse en un producto comercializable. Intentar entregar simultáneamente el back-office, portales externos, movilidad, venta directa y cumplimiento fiscal aumentaría el riesgo de integrar tarde y validar poco.

## Decisión

> Nota (2026-12-24): la precisión de [ADR-0029](0029-sustituir-codigo-a-medida-por-servicios-de-terceros.md) y [ADR-0030](0030-mvp-en-dos-tramos-y-gobernanza-ligera.md) saca el CRM completo (M5) a después del MVP y deja el Tramo 2 con finanzas básicas sin pasarela.

El primer MVP será un **back-office interno** compuesto por:

- identidad, perfiles, permisos y aislamiento por operador;
- datos maestros, catálogo turístico, contratos y tarifarios;
- reservaciones de traslados y excursiones;
- operaciones manuales, proveedores, incidencias y costos;
- CRM/Ventas esencial para cuentas, oportunidades, actividades, cotizaciones y traspaso a Reservaciones (enmendado: fuera del MVP desde el 2026-12-24);
- Finanzas básicas conforme a ADR-0012.

La construcción comenzará con un corte vertical pequeño de llegada `PUJ → hotel`: maestros mínimos, tarifa explicable, reserva, servicio operativo/misión, asignación y documento financiero mínimo. Ese corte prueba contratos y límites antes de ampliar horizontalmente.

Quedan fuera del MVP interno y se construirán después de validarlo:

- portal B2B de agencias;
- PWA de choferes;
- portal y checkout B2C;
- optimización automática avanzada;
- nómina financiera;
- presupuestos y cierres avanzados;
- emisión e-CF real.

El canal inicial será el registro manual por usuarios internos. El back-office inicia en español, con internacionalización preparada. Los servicios pueden valorarse en USD y los pagos registrarse en DOP; toda tasa aplicada se conserva como snapshot del documento correspondiente.

## Consecuencias

- Los portales no condicionan el diseño del frontend interno, pero reutilizarán API, identidad y contratos versionados.
- Las reglas ya definidas para PWA, B2B, B2C y e-CF se conservan como especificaciones posteriores; no se descartan.
- El MVP se entrega por cortes verticales verificables y no mediante capas horizontales incompletas.
- Ninguna fase cambia a Travel Easy como fuente oficial antes del proceso definido en ADR-0005.

## Alternativas consideradas

### Incluir todos los portales en el MVP

Rechazada porque multiplica audiencias, permisos, dispositivos y riesgos antes de validar el núcleo interno.

### Construir cada módulo completo de forma horizontal

Rechazada porque pospone la integración real y permite descubrir incompatibilidades demasiado tarde.
