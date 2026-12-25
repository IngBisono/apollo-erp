# Preguntas de dirección para Apollo

Estado de dirección: **las decisiones P0 fueron aprobadas el 2026-10-02**. Las P1 se resuelven inmediatamente antes del corte funcional que las necesita; las P2 pertenecen a la productización posterior. Este documento es un registro de decisiones y preguntas, no una autorización autónoma para implementar.

## P0 — Resueltas

| Tema | Decisión aprobada | Registro principal |
| --- | --- | --- |
| Primer MVP | Back-office interno con plataforma, catálogo/tarifas, traslados y excursiones, operaciones manuales y Finanzas básica sin pasarela (Tramo 2; precisión de 2026-12-24 en ADR-0029/0030). CRM (M5), portales, PWA, B2C, optimización avanzada, nómina, presupuestos/cierres avanzados y e-CF real quedan después. | ADR-0011, ADR-0029 y ADR-0030 |
| Fuente oficial | Travel Easy sigue oficial hasta una migración aprobada, reconciliada, reversible y autorizada por el propietario. | ADR-0005 |
| Contabilidad | AureusERP mantiene el único libro; el MVP cubre factura/recibo, CxC, CxP, caja/bancos, gastos y conciliación básica. | ADR-0012 |
| Fiscalidad dominicana | El adaptador e-CF existe como límite arquitectónico pero permanece desactivado hasta identificar proveedor/modalidad, validar sandbox/certificación y autorizar su activación. | ADR-0012 |
| Tenancy | Código tenant-aware con despliegue y base de datos dedicados por operador en la primera etapa. | ADR-0003 |
| Usuarios y roles | Administrador general, Reservaciones, Operaciones, Ventas, Finanzas y usuarios externos de agencia. Auditoría forma parte del Administrador general; las aprobaciones gerenciales iniciales corresponden a ese perfil. | ADR-0016 |
| Infraestructura | Desarrollo y base de datos locales primero; despliegue posterior en VPS/plataforma administrada y migración prevista a PostgreSQL administrado/Supabase. | ADR-0015 y `docs/development/local-environment.md` |
| Idioma y moneda | Español inicial con i18n preparada. Servicios normalmente en USD, pagos también en DOP y tasa congelada en el documento que la utiliza. | ADR-0011 y ADR-0012 |
| Canal inicial | Registro manual por usuarios internos. Integraciones, portal B2B, PWA y checkout B2C quedan para entregas posteriores. | ADR-0011 |
| Propiedad/licencia | Apollo propietario, repositorio privado y licencias comerciales de uso, cumpliendo las obligaciones de terceros. | ADR-0013 |

No queda una decisión P0 abierta. El inicio de funcionalidad continúa condicionado a completar los gates técnicos de Fase 0 y a una petición explícita de construcción.

## P1 — Definen reglas operativas

11. ¿Cuándo dos transfers compartidos son compatibles: minutos máximos entre vuelos, dirección, zona, equipaje y tolerancia de espera?
12. ¿Qué servicios o agencias deben ser siempre privados aunque parezcan agrupables?
13. ¿Qué datos determinan si un chofer puede cubrir un servicio: licencia, vehículo, idioma, zona, turno, proveedor, experiencia u otros?
14. ¿Qué jerarquía decide entre flota propia y proveedor externo, y quién puede hacer override?
15. ¿Cuánto tiempo antes debe alertar cada tipo de servicio y a quién se escala si nadie acusa la alerta?
16. En un go-show, ¿quién puede autorizar el servicio provisional y qué evidencia mínima debe quedar antes de prestarlo?
17. ¿Cuáles son los estados exactos de reserva, servicio, factura y pago? ¿Qué transiciones requieren motivo obligatorio?
18. ¿Qué políticas de cancelación, reembolso, no-show y crédito cambian por agencia o producto?
19. ¿Cómo se manejan niños, infantes, asientos especiales, equipaje sobredimensionado y accesibilidad?
20. ¿Qué excursiones se cobran por persona, grupo, embarcación, vehículo o buggy y cómo se calculan ocupantes excedentes?
21. ¿Los proveedores confirman por correo/WhatsApp/portal y debe Apollo conservar la evidencia de esa confirmación?
22. ¿Qué documentos operativos deben generarse: voucher, manifiesto, orden de servicio, ticket, rooming list u otros?
23. ¿Qué reportes diarios/semanales son indispensables y quién recibe cada uno?
24. ¿Cuántas reservas y servicios existen en un día pico y cuántos usuarios concurrentes esperas?

### P1 — Reservaciones pendientes de precisión

- **R1. Resuelta.** En traslados, correo y teléfono son ambos opcionales por ahora; para excursiones se mantiene el requisito de al menos uno (reglas de Reservaciones, §§5–6).
- **R2. Resuelta.** Sin tarifa autorizada compatible se permite confirmar excepcionalmente con `tarifa pendiente`, importe vacío, advertencia y confirmación adicional (reglas de Reservaciones, §5 «Resolución de tarifas»).
- **R3. Resuelta.** La tarifa queda congelada en la revisión confirmada; un cambio posterior requiere una revisión auditable (reglas de Reservaciones, §5 «Resolución de tarifas»).
- **R4.** ¿Cómo deben verse pagos parciales y reembolsos parciales?
- **R5. Resuelta.** El voucher externo no muestra precio, importe, tarifa, condición de cobro ni estado financiero (reglas de Reservaciones, §11 «Voucher»; su PDF corresponde a APOLLO-047).
- **R6.** Una reserva con rutas en fechas diferentes, ¿aparece una vez por cada ruta en el calendario?
- **R7. Resuelta.** Una ruta no se cancela ni se suspende por separado. Se elimina en `Editar reserva`, lo que crea una revisión y conserva el historial. La cancelación afecta a la reserva completa y exige justificación (reglas de Reservaciones, §5 y §9).
- **R8.** ¿Qué rutas adicionales deben existir fuera de la matriz llegada/salida/interhotel/interpuerto?
- **R9. Resuelta.** Cada miembro se guarda como registro separado con nombre; la lista es opcional e independiente de los conteos de adultos, niños e infantes (reglas de Reservaciones, §2 «Miembros de la reserva»).
- **R10.** ¿Qué representa el número de ticket usado en la búsqueda?
- **R11.** ¿Qué prioridad tienen los puntos de recogida definidos por hotel, proveedor y excursión?
- **R12.** ¿Quién puede restaurar una versión y debe escribir una justificación?

### P1 — Operaciones pendientes de precisión

- **O1.** ¿Qué tiempos de espera y evidencias exige cada aeropuerto, puerto, hotel, agencia o producto antes de confirmar un no-show?
- **O2.** ¿Qué estados puede marcar directamente el chofer y cuáles requieren confirmación del despachador?
- **O3.** ¿Puede un chofer rechazar una asignación y qué motivos/escalamiento aplican?
- **O4.** ¿Qué licencias, zonas, idiomas, turnos y habilidades determinan la elegibilidad real de cada chofer?
- **O5.** ¿Qué límites de ventana, desvío, viaje y proximidad de vuelos permiten agrupar compartidos?
- **O6.** ¿Cuál es la cascada inicial de proveedores y cuánto tarda en expirar una oferta?
- **O7.** ¿Cómo se calculan costo por kilómetro/hora, depreciación, combustible y chofer de la flota propia?
- **O8.** ¿Cómo se reparte el costo de una misión compartida entre reservas?
- **O9.** ¿Qué gastos requieren foto, recibo y aprobación previa o posterior?
- **O10.** ¿La primera PWA necesita ubicación solo al cambiar estados o seguimiento mientras permanece abierta?
- **O11.** ¿Qué duración sin conexión debe soportar y qué teléfonos/navegadores usa la flota?
- **O12.** ¿Se requieren firma, fotografía, código o nombre como evidencia de recogida/entrega?

### P1 — Comercial/CRM pendientes de precisión

- **C1.** ¿Qué combinación de datos mínimos, presupuesto, autoridad, fechas y viabilidad convierte una consulta en oportunidad calificada?
- **C2.** ¿Cuáles son los SLA de primera respuesta y seguimiento para agencia activa, nueva agencia, B2C, grupo y VIP?
- **C3.** ¿Qué canales entran integrados en el MVP y cuáles solo se registran manualmente como actividad?
- **C4.** ¿Qué descuentos, pisos de margen, gratuidades y condiciones especiales requieren aprobación, y de quién?
- **C5.** ¿La oportunidad se marca ganada al recibir aceptación o cuando Reservaciones acepta el traspaso? La recomendación es usar `Aceptada` hasta que Reservaciones lo acepte.
- **C6.** ¿Qué evidencias de aceptación son válidas: correo, firma, referencia, pago, WhatsApp registrado u otras?
- **C7.** ¿Qué datos mínimos exige Reservaciones para aceptar el traspaso de cada tipo de servicio?
- **C8.** ¿Cómo se cotizan grupos cuando todavía no existen nombres o titular definitivo sin permitir una reserva incompleta?
- **C9.** ¿Qué roles de Comercial pueden ver costo, proveedor y margen?
- **C10.** ¿Cómo se separan la comisión interna del vendedor y la comisión o tarifa neta de la agencia?
- **C11.** ¿Qué motivos normalizados se usarán para pérdida, descalificación y devolución de traspaso?
- **C12.** ¿Qué cuentas se consideran estratégicas y con qué frecuencia se revisan?
- **C13.** ¿Quién atiende las solicitudes de factibilidad y qué SLA aplica a traslado, excursión, grupo y servicio especial?

### P1 — Finanzas pendientes de precisión

Estas preguntas complementan las decisiones P0 sobre alcance contable, e-CF, roles y monedas; no las sustituyen.

- **F1.** ¿Qué tipos de comprobante utiliza Alcega hoy y quién determina cuál corresponde en cada caso?
- **F2. Resuelta.** Cada agencia se factura por quincena, con una sola factura que agrupa sus servicios: del 1 al 15 y del 16 al último día del mes. Un servicio entra por la fecha en que se presta, en `America/Santo_Domingo`. Además, si la agencia lo pide, se facturan servicios elegidos a mano. Un servicio nunca se factura dos veces.
- **F3. Resuelta.** Una reserva se puede facturar desde que está confirmada. Siempre emite una persona; nada se emite solo.
- **F4. Resuelta.** Finanzas aprueba una tasa DOP/USD por día. La factura conserva la de su fecha.
- **F5.** ¿Qué términos, límites, exposición y bloqueos de crédito existen por agencia?
- **F6. Resuelta.** Por sucursal, una caja en pesos y otra en dólares, más los bancos. El registro es manual y sin pasarela.
- **F7. Resuelta.** Las notas de crédito, las anulaciones (reversos) y la reapertura de un mes cerrado necesitan la aprobación de una segunda persona, distinta de quien las solicita.
- **F8.** ¿Qué documentos y evidencias exige Alcega para aprobar el costo y pago de un proveedor?
- **F9.** ¿Qué parte de la nómina debe calcular Apollo y qué parte llega desde RR. HH., TSS u otro sistema?
- **F10.** ¿Cómo se reparte el costo real de una misión compartida entre las reservas que la componen?
- **F11.** ¿Qué reglas de cancelación y no-show cambian por agencia, producto, tarifa o fecha?
- **F12.** ¿Qué gastos y anticipos manejan choferes/empleados y qué soporte/aprobación exige cada uno?
- **F13.** ¿Cómo se estructura el presupuesto actual y quién es responsable de cada centro de costo?
- **F14.** ¿Qué frecuencia, horizonte y escenarios necesita Gerencia para el pronóstico de caja?
- **F15.** ¿Qué reportes financieros se entregan hoy, a quién, con qué frecuencia y en qué formato?
- **F16.** ¿Qué saldos, facturas abiertas, pagos no aplicados, créditos, proveedores y bancos deben migrarse?
- **F17. Resuelta.** Travel Easy sigue siendo el sistema oficial. Lo que emite Apollo es interno, sin valor fiscal, y se compara a diario con Travel Easy.
- **F18.** ¿Qué proveedor/modalidad de e-CF utiliza Alcega y cuál es su estado actual de certificación como emisor electrónico?

Las respuestas marcadas como resueltas son decisiones del propietario del 2026-12-24.

**ITBIS (provisional).** Por ahora todos los servicios se registran como exentos. El contador no lo ha confirmado y se podrá aplicar ITBIS más adelante: ningún modelo debe suponer que la base y el total son iguales ni fijar un porcentaje en el código.

## P2 — Producto comercial

25. ¿El precio de Apollo será por empresa, usuario, reserva, módulo o una combinación?
26. ¿Cada operador podrá usar su dominio, logotipo, colores, plantillas y numeración fiscal?
27. ¿Qué módulos serán opcionales mediante feature flags?
28. ¿Se permitirá que agencias externas entren a un portal B2B para reservar y ver crédito/comisiones?
29. ¿Qué nivel de soporte, backups y retención ofrecerás a otros operadores?
30. ¿Qué métricas de uso aceptas recopilar y qué telemetría debe permanecer desactivada por privacidad?

## Formato sugerido de respuesta

Puedes responder por número, por ejemplo:

```text
1. Transporte + operaciones + facturación básica.
2. Travel Easy sigue oficial hasta un piloto reconciliado y mi aprobación.
3. ...
```
