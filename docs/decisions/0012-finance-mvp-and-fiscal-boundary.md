# ADR-0012: Alcance financiero del MVP y límite fiscal

- Estado: Aceptado
- Fecha: 2026-10-02

## Contexto

Apollo necesita facturar y controlar dinero sin crear un segundo libro contable ni fingir una integración fiscal dominicana no verificada. Alcega todavía debe confirmar su proveedor y estado de certificación e-CF.

## Decisión

AureusERP será el **único libro contable**. El MVP financiero incorporará gradualmente:

- facturas y recibos internos en PDF;
- cuentas por cobrar y pagos completos o parciales;
- cuentas por pagar y liquidación básica de proveedores;
- caja, bancos y conciliación básica;
- gastos y soportes;
- trazabilidad entre reserva, servicio, documento, pago y movimiento contable.

La emisión e-CF se aislará detrás de un adaptador fiscal versionado y permanecerá desactivada. Activarla exigirá conocer el proveedor o modalidad, validar esquemas y credenciales en sandbox/certificación, probar idempotencia y contingencia, y obtener autorización explícita. Un PDF interno nunca se presentará como e-CF aceptado por DGII.

Nómina, presupuestos complejos, pronósticos avanzados, cierres avanzados y cumplimiento fiscal productivo quedan para entregas posteriores. El diseño puede anticiparlos sin implementar funciones especulativas.

## Consecuencias

- Finanzas puede desarrollarse y probarse sin emitir comprobantes fiscales reales.
- Factura, estado fiscal, entrega, cobro, conciliación y recibo conservan estados independientes.
- Toda integración externa queda fuera del libro y utiliza comandos idempotentes y auditables.
- La futura activación e-CF requiere un ADR o decisión de activación que cite evidencia vigente de DGII y del proveedor.

## Alternativas consideradas

### Construir un libro financiero propio de Apollo

Rechazada porque duplicaría saldos, clientes, proveedores y movimientos.

### Emitir e-CF directamente durante el MVP

Rechazada mientras no existan proveedor, modalidad, sandbox y certificación confirmados.
