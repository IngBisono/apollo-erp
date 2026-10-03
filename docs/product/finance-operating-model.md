# Modelo operativo de Finanzas para Apollo

- Estado: alcance MVP aprobado mediante ADR-0012; implementación no iniciada
- Fecha: 2026-09-27
- Fuente interna principal: `Alcega Travel → Finanzas → Funciones`
- Alcance total: facturación, cuentas por cobrar y pagar, tesorería, caja y bancos, conciliación, ingresos y gastos, presupuestos, pronóstico de caja, nómina, cumplimiento fiscal y reportes
- Alcance MVP: factura/recibo interno, CxC, CxP, caja/bancos, gastos, conciliación y reportes básicos sobre el único libro AureusERP
- Diferido: e-CF real, nómina, presupuestos/pronósticos complejos y cierres/reportes avanzados
- Restricción: este documento no modifica el plan maestro ni autoriza implementación

Este documento convierte las funciones verificadas del área financiera de Alcega Travel y los requisitos añadidos por el usuario en un modelo modular para Apollo. La propuesta mantiene un solo libro contable, evita duplicar reservas, clientes o proveedores y adapta patrones probados de ERP de código abierto a la realidad de un operador turístico dominicano.

## 1. Hallazgos verificados en Trello

Tablero verificado: https://trello.com/b/V047CwyJ/alcega-travel

Lista: **Finanzas**.

Tarjeta de funciones: https://trello.com/c/3lMj4n1P/93-funciones

Tarjetas relacionadas:

- reestructuración departamental: https://trello.com/c/JObMLeq3/18-reestructuraci%C3%B3n-departamental
- límite de Operaciones: https://trello.com/c/dGOruItf/22-funciones
- obtención de datos para facturar un go-show: https://trello.com/c/u4DE57bu/92-2-obtener-sus-datos-para-facturaci%C3%B3n

No se encontró un tablero llamado **Jan Travel**. Se utilizó el tablero **Alcega Travel**, que coincide con el proyecto y con el resto de la estructura departamental.

### Responsabilidades registradas

Trello asigna a Finanzas estas once responsabilidades:

1. validar servicios ejecutados y tarifas acordadas, emitir y enviar facturas, y gestionar correcciones o notas de crédito;
2. controlar cuentas por cobrar, vencimientos, pagos recibidos y estados de cuenta;
3. controlar cuentas por pagar, obligaciones, importes y vencimientos de proveedores;
4. registrar y clasificar ingresos y gastos;
5. realizar conciliaciones bancarias;
6. controlar saldos y movimientos de caja y bancos con sus soportes;
7. preparar y controlar la nómina quincenal y sus pagos;
8. pagar proveedores después de validar servicios e importes;
9. organizar la documentación fiscal y contable;
10. reportar a Gerencia ingresos, gastos, cuentas por cobrar, cuentas por pagar y flujo de efectivo;
11. aplicar cobros, dar seguimiento a vencidos y cerrar cuentas conciliadas.

La tarjeta fija además un límite útil: **Facturación genera y controla el documento de cobro; Contabilidad registra, controla y concilia el dinero**. Aunque hoy ambas funciones estén dentro del mismo departamento, Apollo debe conservar esta separación lógica y de permisos.

### Requisitos añadidos por el usuario

Los siguientes requisitos no aparecen expresamente en la tarjeta de Trello y se incorporan por solicitud directa del usuario:

- presupuestos;
- planificación de entradas y salidas futuras;
- pronóstico de flujo de efectivo;
- seguimiento optimizado de facturas pendientes;
- diseño reusable para otros tour operadores.

Esta distinción evita atribuir al tablero decisiones que todavía requieren aprobación de producto.

## 2. Recomendación ejecutiva

Apollo debe usar una arquitectura financiera de tres capas:

1. **AureusERP como único motor contable:** plan de cuentas, periodos, asientos, saldos, cuentas por cobrar/pagar, pagos, conciliación y estados financieros, usando la línea base condicionada y fijada por ADR-0010.
2. **Módulos Apollo de finanzas turísticas:** elegibilidad para facturar, consolidación B2B, costos por servicio, liquidación de proveedores, crédito de agencias, go-show/no-show, rentabilidad por reserva y pronóstico de caja.
3. **Adaptadores externos:** DGII/e-CF, bancos, pasarelas de pago, importadores de estados y futuras integraciones, sin introducir otro libro contable.

```text
Reservaciones / Operaciones / Comercial / Proveedores / RR. HH.
                          │
                   contratos y eventos
                          │
                          ▼
              Casos de uso financieros Apollo
                          │
              comandos contables idempotentes
                          │
                          ▼
             Único libro mayor de AureusERP
                          │
            ┌─────────────┴─────────────┐
            ▼                           ▼
     Adaptador DGII/e-CF        Bancos y pasarelas
```

Voyant queda excluido del código y dependencias del MVP por ADR-0010. ERPNext, Odoo, Dolibarr y Bigcapital aportan patrones de flujo y UX; su código no se incorporará por defecto por su licencia, arquitectura o por el riesgo de duplicar el núcleo.

## 3. Módulos funcionales propuestos

Apollo tendrá un contexto funcional de **Finanzas** con nueve espacios de trabajo conectados.

### 3.1 Núcleo contable y dimensiones

- plan de cuentas por operador/tenant;
- periodos fiscales, bloqueo y cierre;
- diarios, asientos y doble partida;
- monedas DOP/USD y otras configurables;
- tasas de cambio con fuente, fecha y valor congelado por transacción;
- dimensiones analíticas: agencia, canal, reserva, servicio, ruta, excursión, zona, proveedor, vehículo, centro de costo y sucursal;
- saldos iniciales, migración y reconciliación de apertura;
- libro, balance de comprobación, balance general, resultados y flujo de efectivo contable.

Las dimensiones no crean libros separados. Permiten analizar el mismo asiento desde perspectivas turísticas.

### 3.2 Facturación y documentos fiscales

- bandeja de servicios elegibles para facturar;
- factura B2B consolidada o individual y factura B2C;
- líneas trazables a reserva, ruta, excursión, servicio operativo y regla tarifaria;
- borradores, revisión, autorización, emisión y envío;
- notas de crédito/débito y correcciones sin reescribir documentos emitidos;
- plantillas y destinatarios por agencia;
- estado de entrega y evidencia de envío;
- factura emitida antes del pago y recibo emitido únicamente después de confirmar el pago;
- adaptación DGII/e-CF con estados, reintentos, contingencia y auditoría propios.

### 3.3 Cuentas por cobrar y cobranzas

- saldo, vencimiento y antigüedad por agencia o cliente;
- términos de crédito, límite, exposición y bloqueo configurable;
- estados de cuenta por periodo;
- pagos parciales, anticipos, créditos no aplicados y sobrepagos;
- aplicación de un pago a una o varias facturas;
- calendario de recordatorios y próxima acción;
- promesas de pago, disputas, responsables y escalamiento;
- seguimiento de facturas vencidas por tramos;
- propuestas de castigo o incobrable con aprobación; nunca eliminación silenciosa.

### 3.4 Cuentas por pagar y liquidación de proveedores

- candidato de costo procedente de Operaciones;
- factura/cuenta del proveedor y documentos de soporte;
- comparación entre tarifa contratada, servicio ejecutado y monto reclamado;
- manejo de diferencias, disputas y aprobaciones;
- calendario de vencimientos y corrida de pagos;
- anticipos, pagos parciales, notas de débito/crédito y saldos a favor;
- agrupación de múltiples servicios en una liquidación, conservando el detalle por reserva;
- contabilización y pago separados.

### 3.5 Tesorería, caja, bancos y conciliación

- cuentas bancarias y cajas por moneda y sucursal;
- recibos, desembolsos, depósitos y transferencias internas;
- cierre diario de caja con arqueo y diferencia justificada;
- importación de estados bancarios por archivo y, posteriormente, API;
- reglas sugeridas de coincidencia por referencia, importe, fecha y contraparte;
- partidas pendientes, en tránsito, duplicadas o no identificadas;
- conciliación aprobada con evidencia;
- reversos y ajustes auditables, sin borrar el movimiento original;
- posición de liquidez diaria por cuenta y moneda.

### 3.6 Gastos, anticipos y caja chica

- solicitudes y comprobantes de gasto;
- categorías y dimensiones analíticas;
- anticipos a empleados o choferes;
- liquidación de combustible, peajes, estacionamiento, espera y emergencias;
- aprobación según tipo, monto y centro de costo;
- reembolso o descuento del saldo pendiente;
- validación de duplicados y soportes;
- transferencia del gasto aprobado al único libro contable.

### 3.7 Presupuesto y pronóstico de caja

- presupuesto anual o por periodo, con versiones y escenarios;
- responsables por centro de costo y cuenta;
- revisión, aprobación, vigencia y sustitución de versiones;
- alertas o bloqueo según umbral y política;
- presupuesto frente a comprometido, real y pronosticado;
- pronóstico móvil de caja recomendado a 13 semanas;
- escenarios base, conservador y favorable;
- entradas esperadas basadas en vencimientos y comportamiento de cobro;
- salidas comprometidas por proveedores, nómina, impuestos y gastos;
- explicación de variaciones y acciones de tesorería.

El presupuesto es una autorización/plan y no equivale a efectivo reservado. El estado de flujo de efectivo explica movimientos contabilizados; el pronóstico de caja estima liquidez futura. Apollo debe mostrar ambos sin mezclarlos.

### 3.8 Nómina y pagos al personal

- corrida quincenal;
- periodo, empleados incluidos y componentes agregados;
- revisión de incidencias y datos provenientes de RR. HH.;
- aprobación de la nómina;
- reconocimiento del gasto y de la cuenta por pagar;
- archivo bancario u orden de pago;
- confirmación y conciliación del desembolso;
- acceso restringido a salarios individuales.

RR. HH. será dueño de empleados, contratos, asistencia, ausencias y novedades. Finanzas controla el fondeo, aprobación financiera, obligación, pago y conciliación. Las fórmulas laborales, tributarias y de seguridad social dominicanas requieren una validación separada antes de implementarse.

### 3.9 Cierre, cumplimiento, documentos y reportes

- calendario de cierre diario, mensual y anual;
- checklist con responsables, vencimientos y bloqueos;
- repositorio de soportes ligado a la transacción;
- trazabilidad de quién creó, revisó, aprobó, contabilizó, pagó o revirtió;
- periodos bloqueados y reapertura excepcional aprobada;
- expedientes fiscales y exportaciones requeridas;
- panel ejecutivo y reportes operativos/financieros;
- bitácora de integraciones, fallos y reintentos.

## 4. Arquitectura de fuentes de verdad

| Información | Dueño canónico | Finanzas consume o produce |
| --- | --- | --- |
| Titular, comprador, pasajeros y servicio reservado | Reservaciones | Consume referencias; no copia la reserva completa |
| Tarifa vendida y condición comercial aceptada | Reservaciones/Comercial según origen | Consume instantánea autorizada para facturar |
| Ejecución, no-show, go-show, cancelación y costo operativo | Operaciones | Consume cierre y evidencia; no cambia el estado operativo |
| Agencia, cliente y proveedor | Partes/Contactos | Añade perfil financiero sin duplicar identidad |
| Contrato y tarifario del proveedor | Proveedores/Catálogo | Consume versión aplicable para validar costo |
| Factura, pago, crédito, deuda, asiento y conciliación | Finanzas | Es dueño y publica proyecciones de solo lectura |
| Oportunidad y cotización | Comercial/CRM | Consume resultado facturado/cobrado; no modifica Finanzas |
| Empleado, asistencia y novedad de nómina | RR. HH. | Consume datos; controla la obligación y el pago |

Reglas obligatorias:

- ningún módulo lee o escribe tablas internas de otro;
- los contratos usan identificadores estables y versiones;
- emitir factura, aplicar pago, contabilizar costo, pagar proveedor y reembolsar son operaciones idempotentes;
- una proyección puede reconstruirse; el libro y los documentos fiscales no se regeneran desde cero sin reconciliación;
- el aislamiento por operador se aplica a transacciones, numeraciones, bancos, cajas, documentos y reportes.

## 5. Flujo de facturación turística

### 5.1 Elegibilidad

Una reserva confirmada no siempre debe facturarse inmediatamente. Cada contrato o canal define una política:

- prepago antes del servicio;
- al confirmar la reserva;
- al completar el servicio;
- por corte quincenal o mensual;
- por evento especial autorizado.

Operaciones publica el resultado ejecutado. Apollo crea o actualiza un **candidato de facturación**, no una factura automática irrevocable.

Antes de crear o consolidar el candidato, Finanzas consulta la vigencia autorizada de la reserva. Una reserva `Suspendida · pendiente de reprogramación` o `Cancelada` queda excluida de nuevos candidatos y consolidaciones, aunque una política permita facturar al confirmar. La suspensión o cancelación no borra ni revierte automáticamente candidatos previos, facturas emitidas, pagos, anticipos o créditos: esos casos aparecen como excepción para resolución contable trazable.

```text
Servicio reservado
  → política de facturación aplicable
    → resultado operativo y excepciones
      → candidato facturable
        → validación de tarifa, comprador e impuestos
          → factura borrador
            → revisión/autorización
              → emisión interna en el MVP
                → envío
                  → cobro
                    → recibo
                      → conciliación
```

El candidato conserva:

- operador/tenant;
- comprador facturable;
- reserva y servicio de origen;
- versión de tarifa/contrato;
- política de no-show, cancelación o gratuidad;
- moneda, tasa e impuestos;
- cantidad, unidad facturable y monto;
- evidencias y excepciones;
- clave idempotente.

La clave debe impedir que un reintento, una reapertura del navegador o un evento duplicado facture dos veces el mismo cargo.

### 5.2 Consolidación B2B

Una agencia puede requerir una factura por reserva, por corte o por grupo. El agrupador aplica únicamente reglas configuradas y muestra antes de emitir:

- servicios incluidos y excluidos;
- referencias de agencia;
- fechas de servicio;
- subtotal, impuestos, créditos y total;
- diferencias o datos faltantes;
- trazabilidad de cada línea hasta su servicio.

Consolidar no pierde granularidad. Una nota de crédito puede afectar una línea concreta sin deshacer pagos o servicios ajenos.

### 5.3 B2C y pagos directos

- admite anticipo, saldo, pago total y múltiples medios;
- pago iniciado, autorizado, capturado, fallido, devuelto y conciliado son estados diferentes;
- registrar “pagado” no sustituye la evidencia del movimiento;
- la caja o pasarela confirma la recepción y Contabilidad la concilia;
- un reembolso exige decisión y permiso de Finanzas/Contabilidad, según la regla ya aprobada en Reservaciones.

### 5.4 Excepciones turísticas

- **No-show:** es facturable por defecto para cubrir el compromiso operativo. Solo una excepción contractual explícita y autorizada puede reducir o eliminar el cargo.
- **Cancelación:** cualquier cargo o devolución se calcula desde la política vigente y se documenta; una factura emitida se corrige mediante el documento correspondiente.
- **Go-show:** crea un expediente financiero provisional. La investigación identifica comprador, tarifa y condición; no se factura silenciosamente hasta quedar regularizado y autorizado.
- **Gratuidad:** requiere motivo y aprobación; mantiene costo y valor de referencia para medir el impacto.
- **Cambio de pasajero o ruta:** no reescribe una factura emitida. Produce diferencia, nota o nueva línea según el caso.
- **Servicio compartido agrupado:** el ingreso se conserva por reserva; el costo real de la misión se distribuye por una regla explícita y versionada.

## 6. Flujo de cuentas por cobrar y cobranzas

### Estados independientes

- estado del documento: borrador, autorizado, emitido, corregido o anulado según la vía legal;
- estado fiscal: no requerido, pendiente, aceptado, rechazado, contingencia o error técnico;
- estado de entrega: pendiente, enviado, entregado o fallido;
- estado de cobro: no vencido, parcial, pagado, vencido, en disputa o incobrable propuesto;
- estado de conciliación: no conciliado, parcialmente conciliado o conciliado.

No se comprimirá todo en una etiqueta “pagada/no pagada”.

### Flujo recomendado

1. emitir y enviar la factura a los contactos financieros correctos;
2. calcular vencimiento desde los términos acordados;
3. mostrar próxima acción y responsable;
4. enviar recordatorios configurables antes/después del vencimiento;
5. registrar contacto, promesa de pago o disputa;
6. recibir y aplicar el pago a documentos específicos;
7. mantener créditos no aplicados hasta una decisión explícita;
8. conciliar el movimiento bancario;
9. cerrar el caso cuando saldo y conciliación coinciden.

La comunicación automática se suspende para facturas disputadas, pagos recibidos pendientes de conciliación o cuentas bloqueadas manualmente. Antes de enviar una reclamación, Apollo revisa si existe un pago sin aplicar o un error de entrega.

### Crédito de agencias

Finanzas controla:

- límite autorizado;
- saldo facturado;
- servicios prestados todavía no facturados;
- pagos no aplicados;
- exposición total;
- facturas vencidas;
- excepciones y aprobador.

Comercial y Reservaciones ven una proyección de disponibilidad de crédito, pero no pueden modificar el límite ni borrar bloqueos. Se recomienda que el MVP alerte y requiera aprobación humana; el bloqueo automático total debe configurarse por operador y contrato.

## 7. Flujo de cuentas por pagar

```text
Costo estimado de Operaciones
  → costo comprometido con proveedor
    → servicio ejecutado/cerrado
      → candidato de cuenta por pagar
        → factura o soporte del proveedor
          → validación de tarifa + servicio + importe
            → aprobación
              → obligación contabilizada
                → corrida de pagos
                  → pago
                    → conciliación bancaria
```

Los costos estimado, comprometido y real permanecen separados. Operaciones documenta el servicio y el costo; Finanzas valida, contabiliza y paga.

### Validaciones mínimas

- proveedor autorizado y activo;
- contrato/tarifa vigente para fecha, zona, modalidad y tipo de servicio;
- servicio realmente prestado o excepción aprobada;
- cantidad/unidad facturable correcta;
- monto, moneda, impuestos y retenciones;
- ausencia de documento o servicio duplicado;
- soportes obligatorios;
- diferencia dentro del umbral o aprobada.

Una excursión con transporte incluido por el proveedor produce el costo pactado de la excursión. No se inventa un chofer, vehículo o costo interno para completar el flujo.

## 8. Caja, bancos y flujo de efectivo

### Tres vistas que no deben confundirse

1. **Posición de caja:** saldo disponible ahora por banco, caja y moneda.
2. **Flujo de efectivo contable:** entradas y salidas contabilizadas en un periodo.
3. **Pronóstico de caja:** proyección futura basada en vencimientos, compromisos y supuestos.

### Conciliación

El extracto bancario y el asiento interno se mantienen como registros distintos hasta conciliarlos. Apollo puede sugerir coincidencias, pero debe mostrar la explicación y permitir:

- coincidencia uno a uno;
- un movimiento contra varias facturas;
- varios movimientos contra una obligación;
- comisiones y diferencias justificadas;
- depósito en tránsito;
- pago recibido sin identificar;
- reverso o devolución;
- rechazo de sugerencia.

El saldo “en libros” y el saldo “en banco” se presentan con partidas conciliatorias. Ninguna conciliación puede fabricar un ingreso solo para cuadrar.

## 9. Presupuesto y pronóstico de caja

### Presupuesto

Dimensiones iniciales recomendadas:

- cuenta contable;
- centro de costo/departamento;
- sucursal;
- zona turística;
- flota propia frente a servicios externalizados;
- proyecto o iniciativa.

No se recomienda presupuestar cada reserva. Agencia, producto o ruta deben usarse para análisis y pronóstico cuando aporten señal, evitando una planificación inmanejable.

Estados: borrador, en revisión, aprobado, activo, sustituido y cerrado. Una revisión crea una versión nueva y conserva la anterior.

### Pronóstico móvil de caja

La vista recomendada usa trece semanas y permite ampliar a mensual. Cada entrada/salida muestra fuente y confianza:

- saldo inicial conciliado;
- facturas por cobrar según vencimiento y comportamiento histórico;
- ventas/prepagos esperados con supuestos explícitos;
- cuentas por pagar aprobadas;
- costos operativos comprometidos aún no facturados;
- nómina, impuestos y gastos recurrentes;
- inversiones o desembolsos planificados;
- colchón mínimo de liquidez.

El usuario puede comparar base/conservador/favorable sin alterar el libro. Toda modificación manual exige autor, motivo y fecha.

## 10. Estados y controles de integridad

### Factura

`borrador → en revisión → autorizada → emisión fiscal → emitida → enviada`

El saldo puede quedar `pendiente`, `parcial`, `pagado`, `vencido` o `en disputa`. Una corrección emitida genera nota o documento sucesor; no edita el original.

### Cuenta por pagar

`candidata → pendiente de soporte → en validación → discrepancia o aprobada → contabilizada → programada → pagada → conciliada`

### Movimiento de caja/banco

`registrado/importado → contabilizado → liquidado en banco → conciliado`, con reverso enlazado cuando corresponda.

### Presupuesto

`borrador → presentado → aprobado → activo → sustituido/cerrado`.

### Cierre contable

`abierto → en cierre → revisado → cerrado`. Reabrir requiere permiso reforzado, motivo y auditoría.

### Invariantes

- todo asiento cuadra débitos y créditos;
- toda factura/cuenta tiene contraparte, moneda y fecha;
- un pago no puede aplicarse por encima de su importe disponible;
- una misma línea de servicio no se factura dos veces salvo cargo adicional explícito;
- un costo no se paga dos veces;
- los periodos cerrados no reciben movimientos ordinarios;
- reversar crea un registro compensatorio y no borra el original;
- toda emisión fiscal mantiene solicitud, respuesta y correlación;
- los totales por dimensión reconcilian con el libro general.

## 11. Roles y segregación de funciones

| Rol | Capacidades principales | Restricciones clave |
| --- | --- | --- |
| Facturación | preparar, validar y enviar facturas/estados | no concilia bancos ni aprueba su propia nota excepcional |
| Cuentas por cobrar/Cobranzas | seguimiento, promesas, disputas y aplicación propuesta | no altera tarifas ni límites sin aprobación |
| Cuentas por pagar | validar cuentas y preparar corrida | no aprueba y ejecuta por sí solo un pago sensible |
| Cajero/Tesorería | registrar caja, bancos y preparar pagos | no modifica facturas ni costos de origen |
| Contador/Controller | contabilizar, conciliar, cerrar y revisar | reaperturas y ajustes sensibles requieren autorización |
| Gerente financiero | políticas, crédito, presupuestos y aprobaciones | acciones quedan auditadas; no elimina historial |
| Gerencia/Auditor | lectura, reportes y evidencia | sin mutación operativa por defecto |

Para equipos pequeños se permiten combinaciones de roles, pero Apollo conserva las capacidades separadas y aplica doble control por monto, tipo de operación o riesgo. Las suplencias son temporales, fechadas y auditadas.

## 12. Pantallas y experiencia de trabajo

### Centro de Finanzas

- posición de caja hoy;
- cobros y pagos próximos;
- facturas por vencer/vencidas;
- obligaciones pendientes;
- conciliaciones abiertas;
- presupuesto y pronóstico;
- incidencias fiscales/integraciones;
- checklist de cierre.

### Bandeja de facturación

Tabla de alta densidad con filtros por periodo de servicio, agencia, canal, tipo, referencia, estado operativo, moneda y política de facturación. Incluye selección masiva controlada, vista previa de consolidación y alertas de datos faltantes.

### Cobranza

Lista priorizada por vencimiento, importe, exposición, promesa incumplida y disputa. Cada cuenta muestra saldo, aging, contactos, historial, próxima acción y pagos no aplicados.

### Proveedores y pagos

Bandejas separadas para candidatos, discrepancias, obligaciones aprobadas y corrida de pago. El detalle une servicio, tarifa, evidencia, documento, asiento, pago y conciliación.

### Tesorería

Vista por banco/caja/moneda, conciliador con dos paneles, movimientos no identificados, depósitos en tránsito y cierre de caja.

### Presupuesto y caja proyectada

Tabla por periodo/dimensión con presupuesto, comprometido, real, pronóstico y variación. El gráfico complementa la tabla; no oculta los importes ni supuestos.

### Accesibilidad y seguridad

- estados comunicados por texto e icono, no solo color;
- navegación completa por teclado y foco visible;
- totales y cambios anunciables por lector de pantalla;
- confirmación reforzada para emitir, pagar, reembolsar, revertir, cerrar o reabrir;
- datos bancarios y salarios enmascarados según permiso;
- proveedores, costos y márgenes nunca aparecen en vouchers o portales de clientes.

## 13. Automatizaciones recomendadas

Automatizar inicialmente:

- creación idempotente de candidatos de factura/costo;
- cálculo de vencimientos y aging;
- detección de faltantes o duplicados;
- recordatorios de revisión, cobro, pago y conciliación;
- sugerencias de coincidencia bancaria explicables;
- actualización del pronóstico desde documentos vigentes;
- alertas de presupuesto y exposición de crédito;
- preparación de reportes y checklist de cierre;
- reintentos técnicos seguros para e-CF y pasarelas.

Mantener con aprobación humana:

- emisión definitiva de documentos fiscales durante el MVP;
- excepción de tarifa o impuesto;
- nota de crédito/débito;
- alta o cambio de límite de crédito;
- pago a proveedor;
- reembolso, castigo o condonación;
- conciliación ambigua;
- ajuste contable, reapertura de periodo y cambio de presupuesto.

## 14. Métricas y reportes

### Gestión diaria

- caja disponible y saldo por conciliar;
- cobros esperados/recibidos hoy;
- pagos aprobados y próximos;
- facturas/costos pendientes de validar;
- errores de emisión o envío;
- cajas sin cerrar.

### Cuentas por cobrar

- aging por agencia y moneda;
- días promedio de cobro;
- facturas vencidas y promesas incumplidas;
- exposición de crédito incluyendo servicios no facturados;
- pagos no aplicados y disputas.

### Cuentas por pagar

- aging de proveedores;
- vencimientos y descuentos aplicables;
- diferencia tarifa–factura;
- servicios ejecutados aún no documentados;
- pagos preparados, aprobados y conciliados.

### Gestión y rentabilidad turística

- ingreso, costo y margen por reserva, agencia, canal, excursión, ruta, zona y proveedor;
- margen cotizado frente a realizado;
- costo propio frente a externalizado;
- impacto de gratuidades, cancelaciones, no-show y go-show;
- facturado frente a cobrado;
- presupuesto frente a comprometido, real y pronosticado;
- flujo de efectivo contable y pronóstico de liquidez.

Toda métrica debe indicar moneda, periodo, base de cálculo y hora de actualización. “Vendido”, “reservado”, “operado”, “facturado” y “cobrado” se mantienen como hitos distintos.

## 15. Patrones estudiados y decisión de reutilización

| Sistema | Licencia verificada | Patrón útil | Uso recomendado en Apollo |
| --- | --- | --- | --- |
| AureusERP | MIT | plugins de Accounting, Accounts, Invoices y Payments; Laravel/Filament | base ejecutable y único motor, sujeto a spike de integridad/madurez |
| Voyant | No verificable durante el spike | antecedente conceptual | excluido del código y dependencias del MVP; reconsideración solo mediante nuevo análisis con fuente inmutable y licencia verificable |
| Apache OFBiz | Apache-2.0 | eventos/documentos de negocio hacia GL, AR/AP, acuerdos y multimoneda | referencia o reutilización puntual tras análisis; no adoptar el framework completo |
| ERPNext | GPL-3.0 | ciclo integral, ledger inmutable, AR/AP, pagos, bancos, presupuestos, dimensiones y cierres | referencia funcional y de pruebas; no copiar código al producto propietario |
| Odoo Community | LGPL-3.0 en el núcleo; licencias de add-ons variables | seguimiento de facturas, conciliación, contabilidad analítica y UX | referencia de flujo/UI; revisión legal por módulo antes de cualquier reutilización |
| Dolibarr | GPL-3+ | modularidad, facturas cliente/proveedor, banco/caja y doble partida | referencia funcional; no copiar código por defecto |
| Bigcapital | AGPL-3.0 | contabilidad headless, API y reportes financieros | referencia de contratos/API; no incorporar código sin estrategia AGPL explícita |
| Akaunting | BSL actual | dashboard, facturación, gastos, bancos y extensiones | referencia visual solamente; no asumir que es MIT ni reutilizable comercialmente |

Fuentes primarias:

- AureusERP: https://github.com/aureuserp/aureuserp
- ADR-0010: disposición de Voyant y línea base fijada de AureusERP
- ERPNext Accounting: https://docs.frappe.io/erpnext/accounting-introduction
- ERPNext Budget: https://docs.frappe.io/erpnext/budget
- Frappe HR Payroll Entry: https://docs.frappe.io/hr/payroll-entry
- Odoo invoice follow-up: https://www.odoo.com/documentation/19.0/applications/finance/accounting/payments/follow_up.html
- Odoo bank reconciliation: https://www.odoo.com/documentation/19.0/applications/finance/accounting/bank/reconciliation.html
- Apache OFBiz Accounting: https://nightlies.apache.org/ofbiz/stable/ofbiz/pdf/user-manual.pdf
- Dolibarr: https://github.com/Dolibarr/dolibarr
- Bigcapital: https://github.com/bigcapitalhq/bigcapital
- Akaunting: https://github.com/akaunting/akaunting
- DGII, documentación e-CF: https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Paginas/documentacionSobreE-CF.aspx

La matriz es una decisión de arquitectura, no asesoría legal. Toda dependencia o fragmento reutilizado deberá registrarse en procedencia, `THIRD_PARTY_NOTICES` y SBOM.

## 16. Localización dominicana y e-CF

La facturación dominicana no debe codificarse dentro del formulario genérico de factura. Se propone un adaptador versionado que:

- selecciona el tipo de comprobante mediante reglas aprobadas;
- valida datos fiscales del emisor y receptor;
- construye y firma el documento requerido;
- conserva solicitud, hash, respuesta, número, fecha y correlación;
- distingue rechazo funcional de error técnico;
- reintenta sin duplicar emisión;
- soporta contingencia y regularización;
- recibe y procesa acuses, aprobación comercial y anulaciones cuando apliquen;
- impide editar el documento aceptado;
- se prueba contra el proceso vigente de certificación.

La DGII mantiene formatos, XSD, procesos de certificación e instructivos que cambian. La implementación debe fijar versiones de esquema y pasar validación por un especialista fiscal/contable dominicano antes de producción.

## 17. Plan de validación antes de incorporar al plan maestro

### Spike AureusERP

Verificar con datos sintéticos:

- instalación y compatibilidad PostgreSQL;
- aislamiento multiempresa/tenant;
- asientos balanceados e inmutabilidad;
- factura, nota, pago parcial, anticipo, reverso y conciliación;
- AR/AP y cierres;
- multimoneda;
- extensión mediante plugins sin modificar el núcleo;
- permisos por capacidad;
- API/eventos e idempotencia;
- rendimiento y calidad de pruebas;
- exportación completa y recuperación.

Que el repositorio describa una función no es evidencia suficiente para aprobarla. Los reportes de versiones recientes muestran cambios en facturas, cuentas y proveedores, por lo que el spike es un gate real.

### Validación de procesos con Alcega

Usar ejemplos anonimizados de:

- factura B2B individual y consolidada;
- venta B2C prepagada y pago en efectivo;
- pago parcial y crédito no aplicado;
- factura vencida con promesa/disputa;
- go-show pendiente de identificar comprador;
- no-show facturable y no facturable;
- costo propio y proveedor externo;
- diferencia entre tarifa contratada y factura del proveedor;
- caja chica/anticipo de chofer;
- pago y conciliación bancaria;
- nómina quincenal agregada;
- presupuesto, variación y pronóstico de caja;
- nota de crédito, reembolso y reapertura excepcional.

## 18. Escenarios mínimos de aceptación

1. Un servicio completado genera un solo candidato facturable aunque el evento se reciba dos veces.
2. Una agencia recibe una factura consolidada con líneas rastreables a cada reserva y referencia.
3. Un pago parcial reduce el saldo sin marcar la factura como pagada.
4. Un depósito sin referencia queda no aplicado y no cierra una factura por suposición.
5. Una factura disputada deja de recibir recordatorios automáticos mientras se investiga.
6. Una nota de crédito conserva el documento original y su efecto contable.
7. Un go-show no se factura hasta resolver comprador, tarifa y autorización.
8. Un no-show aplica la política del contrato, no una regla global implícita.
9. Un costo de proveedor no se paga sin servicio, tarifa y soporte validados o excepción aprobada.
10. Un servicio externalizado no crea costo ficticio de flota propia.
11. La conciliación muestra diferencia entre banco y libros sin inventar movimientos.
12. Un usuario no puede preparar, aprobar, ejecutar y conciliar por sí solo un pago sobre el umbral configurado.
13. Un periodo cerrado rechaza movimientos ordinarios y registra cualquier reapertura.
14. Presupuesto, comprometido, real y pronóstico permanecen diferenciados.
15. Comercial puede ver exposición y estado resumido, pero no alterar crédito, pagos o facturas.
16. Reservaciones puede marcar la condición inicial pagada/crédito/gratuidad según su permiso, pero no ejecutar reembolsos.
17. Una reserva suspendida o cancelada no genera un candidato facturable nuevo ni entra en una consolidación.
18. Suspender o cancelar una reserva ya facturada no anula el documento ni mueve pagos automáticamente; Finanzas recibe una excepción y decide el ajuste autorizado.
19. Operaciones entrega costo y resultado; no contabiliza ni paga.
20. Una respuesta fiscal repetida no duplica el documento.
21. Los reportes por dimensión reconcilian con el libro general.
22. Un operador nunca ve cuentas, bancos, facturas o saldos de otro tenant.

## 19. Decisiones resueltas y preguntas por fase

### Resueltas para el MVP

- Las facturas de agencia se preparan por un rango de fechas elegido por el usuario y este selecciona qué reservas incluir.
- La elegibilidad se basa en la fecha de prestación del servicio; un no-show continúa siendo facturable.
- El documento de cobro es la factura; confirmar el pago genera el recibo correspondiente. La proforma no forma parte del flujo del MVP.
- Reservas suspendidas o canceladas no generan candidatos nuevos ni entran en consolidaciones.
- La moneda de servicio predeterminada es USD; el pago puede registrarse en DOP y la tasa aplicada se fija al crear la factura.
- El porcentaje de recargo/comisión y el enlace de pago Azul se capturan al generar la factura.
- Se admiten pagos parciales por generalización, aunque Alcega normalmente opere pagos completos.
- Las excepciones gerenciales iniciales las aprueba el Administrador general.
- La nómina, los presupuestos complejos y los cierres avanzados quedan fuera del MVP.
- La emisión e-CF real permanece desactivada hasta validar proveedor/modalidad, sandbox o certificación y autorización.
- Travel Easy sigue siendo la fuente oficial hasta una migración aprobada, reconciliada y reversible.

### Abiertas antes del corte financiero que las necesite

1. Antes de activar e-CF: ¿Alcega ya es emisor electrónico, qué tipos de comprobante utiliza y qué proveedor/modalidad opera?
2. ¿Qué términos y límites de crédito existen por agencia?
3. ¿Qué bancos, cajas, sucursales y medios de pago, además de Azul, deben entrar al MVP?
4. ¿Qué montos o condiciones requieren aprobación adicional a la del Administrador general?
5. ¿Qué soportes exige Alcega para aprobar el pago de un proveedor?

### Prioridad media

11. ¿Cómo se distribuye el costo de una misión compartida entre reservas?
12. ¿Qué políticas de cancelación/no-show cambian por agencia, producto o tarifa?
13. ¿Qué gastos y anticipos manejan choferes y empleados?
14. ¿Qué estructura presupuestaria usa Alcega hoy y quién es dueño de cada presupuesto?
15. ¿Qué frecuencia y horizonte necesita Gerencia para el pronóstico de caja?
16. ¿Qué reportes se entregan hoy y en qué formato?
17. ¿Qué saldos, facturas abiertas, pagos no aplicados y documentos deben migrarse desde Travel Easy u otras hojas?

## 20. Secuencia recomendada de entrega futura

Esta secuencia aplica al alcance total; ADR-0012 separa lo que pertenece al MVP de lo diferido:

1. decisiones financieras, mapa de datos y spike de AureusERP;
2. núcleo contable, dimensiones, periodos y migración controlada;
3. candidatos de facturación, factura B2B/B2C y cuentas por cobrar;
4. pagos, caja, bancos y conciliación;
5. cuentas por pagar y liquidación de costos operativos/proveedores;
6. gastos, anticipos y caja chica;
7. presupuesto y pronóstico de caja;
8. nómina financiera integrada con RR. HH.;
9. reportes, cierres y auditoría;
10. e-CF/DGII se activa en una fase posterior, solo después de certificación y autorización; mientras tanto los documentos del MVP son internos y no fiscales;
11. migración reconciliada, operación en paralelo controlada y corte reversible.

Travel Easy continuará como fuente operativa oficial hasta una migración aprobada, reconciliada y reversible.
