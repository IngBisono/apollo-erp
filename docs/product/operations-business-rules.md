# Reglas de negocio del módulo de Operaciones

- Estado: propuesta aprobada para planificación
- Fecha: 2026-09-24
- Alcance: planificación, coordinación, despacho, seguimiento, excepciones y costos del MVP interno; especificación posterior del portal PWA de choferes

Este documento convierte la propuesta operativa aceptada en reglas verificables. Todavía no representa un esquema definitivo de base de datos ni autoriza la implementación.

## 1. Estructura del módulo

Apollo tendrá un único contexto funcional de **Operaciones** con seis espacios de trabajo conectados, no seis sistemas independientes:

1. **Planificación:** demanda futura, capacidad, servicios sin planificar y preparación D-7/D-2.
2. **Coordinación:** composición de misiones, secuencia de paradas y revisión D-1.
3. **Despacho:** asignaciones, confirmaciones y salida de recursos.
4. **Control en vivo:** seguimiento, riesgo, retrasos, alertas e incidencias.
5. **Excepciones:** servicios no previstos, rescates, no-show y go-show.
6. **Costos y cierre:** estimado, comprometido, real, evidencia y entrega a Contabilidad.

La interfaz puede presentarlos como vistas o pestañas diferentes, pero comparten el mismo modelo, historial y permisos.

## 2. Modelo operacional

```text
Reserva
  └── Ruta o servicio solicitado
        └── Servicio operativo
              └── Misión
                    ├── Paradas ordenadas
                    ├── Chofer
                    ├── Vehículo
                    └── Proveedor externo, cuando aplique
```

### Servicio operativo

- Es la obligación concreta de prestar un traslado o dar seguimiento operacional a una excursión.
- Una ruta de traslado confirmada genera un servicio operativo vinculado, sin duplicar la reserva.
- Una excursión cuyo proveedor incluye el transporte genera un servicio operativo de seguimiento al proveedor, no una asignación ficticia de chofer o vehículo propio.
- Conserva la referencia a la reserva, pero su planificación y ejecución pertenecen a Operaciones.

### Misión

- Es la unidad ejecutable que se asigna y despacha.
- Puede contener uno o varios servicios compartidos compatibles.
- Un servicio privado ocupa una misión exclusiva y nunca se agrupa automáticamente.
- Una misión puede tener varias paradas ordenadas de recogida, entrega, apoyo o reposicionamiento.
- Reorganizar una misión no cambia silenciosamente el precio, titular ni condiciones comerciales de la reserva.

### Parada

Cada parada mantiene ubicación, ventana horaria, tipo, orden, pasajeros afectados, instrucciones, restricciones de acceso y evidencia operativa. El orden real y sus cambios quedan auditados.

### Evento operacional

Toda transición relevante se registra como evento append-only con actor, momento, origen, datos anteriores/nuevos, ubicación cuando esté autorizada y motivo cuando corresponda. La vista actual es una proyección; el historial no se reescribe.

## 3. Horizontes de trabajo

### D-7 a D-2: previsión

- Proyectar demanda por día, zona, franja, tipo, modalidad y capacidad.
- Identificar servicios privados, necesidades especiales, picos y dependencia de proveedores.
- Mostrar capacidad propia disponible y déficit probable.

### D-1: coordinación

- Proponer agrupaciones compatibles y misiones.
- Ordenar paradas y sugerir chofer, vehículo o proveedor.
- Detectar servicios sin asignar, conflictos, capacidad insuficiente y confirmaciones pendientes.
- Congelar una línea base auditable al cerrar la coordinación, sin impedir cambios posteriores justificados.

### Día del servicio: despacho y control

- Confirmar asistencia del chofer, disponibilidad del vehículo y aceptación del proveedor.
- Priorizar servicios de los próximos 60 y 120 minutos.
- Mostrar retrasos, desviaciones, falta de confirmación, incidentes y alternativas.

### Cierre

- Capturar tiempo, kilómetros, espera, peajes, estacionamiento, gastos e incidencias.
- Comparar costo estimado, comprometido y real.
- Entregar el costo documentado a Contabilidad para validación, contabilización y pago.

## 4. Estados separados

Apollo no utilizará una sola etiqueta para planificación, ejecución, riesgo y proveedor.

### Estado de planificación

- no planificado;
- planificado;
- asignado;
- confirmación pendiente;
- confirmado.

### Estado de ejecución

- pendiente;
- despachado;
- aceptado por el chofer;
- en camino a la recogida;
- en el punto de recogida;
- esperando;
- pasajero abordó;
- en servicio;
- llegó al destino;
- completado;
- no-show;
- fallido;
- cancelado.

La secuencia exacta puede simplificarse en pantallas externas, pero los eventos detallados se conservan. El chofer solo puede avanzar por transiciones permitidas; un salto o corrección del despachador exige permiso y motivo.

### Riesgo derivado

- a tiempo;
- requiere atención;
- en riesgo;
- retrasado;
- incidente activo.

El riesgo se calcula a partir de ventanas, hora actual, eventos, ETA y confirmaciones. No es un estado editable libremente.

### Confirmación de proveedor

- no requerida;
- por enviar;
- ofrecida;
- aceptada;
- rechazada;
- expirada;
- sustituida;
- cancelada.

El proveedor puede aceptar una misión sin que eso signifique que el servicio ya está en ejecución.

### Proyección para Reservaciones

Reservaciones ve una proyección simplificada: pendiente, confirmado, en curso, completado, no-show o cancelado. No modifica los eventos operativos salvo la cancelación autorizada definida en el módulo de Reservaciones.

## 5. Compatibilidad y asignación

Antes de puntuar una alternativa, Apollo aplica restricciones duras:

- un servicio privado no es agrupable;
- capacidad de pasajeros y equipaje;
- accesibilidad, silla infantil y necesidades especiales;
- tipo, autorización, mantenimiento y disponibilidad del vehículo;
- licencia, turno, descanso, zona, idioma y habilitación del chofer;
- contrato, vigencia y servicios autorizados del proveedor;
- ventanas de recogida y entrega;
- máximo de viaje y desvío permitido al pasajero;
- restricciones de acceso a hotel, aeropuerto, puerto o punto de interés.

Solo las opciones factibles pasan al puntaje. Inicialmente el motor **sugiere** y una persona autorizada confirma.

El puntaje puede considerar:

- puntualidad y riesgo;
- preferencia configurable por flota propia;
- kilómetros y tiempo en vacío;
- costo, espera y desvío;
- equilibrio de carga entre choferes;
- margen y desempeño histórico del proveedor.

Cada sugerencia debe explicar por qué es válida y por qué fue priorizada. La automatización sin aprobación humana solo podrá habilitarse después de comparar decisiones reales, definir umbrales y aprobar un ADR posterior.

## 6. Proveedores externos

El flujo de externalización adapta el modelo de tendering del transporte de carga:

1. marcar la misión como candidata a externalización;
2. sugerir proveedores por contrato, autorización, zona, capacidad, desempeño y costo;
3. ofrecer el servicio al proveedor priorizado;
4. registrar aceptación, rechazo o expiración y su evidencia;
5. recibir chofer, vehículo y contacto operativos cuando aplique;
6. monitorear el cumplimiento del SLA y cerrar el costo real.

El MVP utiliza una cascada configurada de proveedores, no una subasta. Los datos del proveedor siguen siendo internos y nunca se imprimen en vouchers ni se exponen a agencias o pasajeros.

## 7. Servicios no previstos

La acción `Agregar servicio no previsto` debe distinguir:

- go-show;
- solicitud urgente de agencia;
- rescate por avería;
- sustitución de vehículo;
- apoyo a una misión;
- reposicionamiento sin pasajeros.

Un movimiento con pasajeros crea un servicio operativo provisional y un flujo de regularización de reserva cuando corresponda. Un reposicionamiento es un movimiento operacional no facturable y no crea una reserva falsa.

### Go-show

`Go-show` es el origen de una excepción y un proceso de regularización, no un estado terminal de ejecución.

- Origen: `GO_SHOW`.
- Regularización: pendiente, en investigación, regularizado o rechazado con resolución.
- Ejecución: sigue pendiente, en curso y completado, o la transición que realmente corresponda.

El flujo enlaza pasajero, evidencia disponible, autorización provisional, servicio prestado, investigación de correo/agencia, reserva regularizada y resolución.

### No-show

El flujo recomendado es:

1. registrar llegada al punto;
2. iniciar tiempo de espera;
3. registrar intento de contacto;
4. documentar motivo/evidencia;
5. solicitar o registrar confirmación del despachador según la política;
6. cerrar como no-show sin borrar la misión ni la reserva.

Los tiempos y evidencias exactos serán configurables por operador, agencia, producto o punto.

## 8. Torre de control

### Indicadores superiores

- servicios en los próximos 60 y 120 minutos;
- sin asignar;
- sin confirmar;
- en riesgo;
- retrasados;
- incidentes activos;
- no-show y go-show;
- costo estimado del día.

### Área principal

Una línea de tiempo o tabla densa muestra hora, zona, servicio, paradas, chofer, vehículo o proveedor, ETA/desviación, estados, riesgo y acciones. Las excepciones y los servicios próximos tienen prioridad visual.

### Área contextual

El mapa complementa la lista; no la sustituye. El panel de detalle muestra historial, pasajeros mínimos necesarios, instrucciones, costos permitidos, alternativas y comunicación.

### Concurrencia

- Usar control optimista de versión.
- Actualizar únicamente los campos enviados por la acción.
- Avisar si la misión cambió desde que el coordinador la abrió.
- Evitar `last write wins` silencioso en asignaciones, orden de paradas y estados.

## 9. PWA de choferes posterior al MVP interno

Después de validar el back-office interno, la primera solución móvil será una **Progressive Web App** responsive, instalable desde el navegador y conectada a las mismas APIs versionadas de Apollo. No se desarrollarán inicialmente aplicaciones nativas separadas para Android e iOS. Esta sección conserva el contrato futuro; no amplía el MVP definido en ADR-0011.

### Capacidades de la primera PWA

- inicio de sesión seguro y sesión revocable;
- lista de servicios asignados y próximos;
- aceptación o rechazo con motivo cuando la política lo permita;
- datos mínimos del pasajero e instrucciones necesarias;
- acceso a navegación externa;
- avance secuencial de estados;
- temporizador de espera;
- registro de incidencia y gasto adicional;
- cierre del servicio;
- funcionamiento asistido sin conexión mediante cola local y sincronización idempotente;
- acceso rápido mediante icono en la pantalla de inicio.

### Información que no verá el chofer

- precio de venta o margen;
- crédito o condición financiera de la agencia;
- información comercial completa del proveedor;
- notas internas ajenas a la operación;
- datos de pasajeros de otros servicios.

### Ubicación y evolución móvil

- La primera PWA puede capturar ubicación durante acciones o mientras permanece activa, siempre con autorización y política de privacidad.
- No se prometerá rastreo continuo fiable con el teléfono bloqueado como capacidad puramente PWA.
- Si la operación demuestra que el GPS permanente en segundo plano es obligatorio, se evaluará una envoltura híbrida o aplicación nativa que reutilice contratos y backend; esa decisión requerirá un ADR nuevo.

## 10. Costos operativos

Cada misión conserva tres cifras separadas:

1. **Estimado:** calculado al planificar.
2. **Comprometido:** aceptado con un proveedor o recurso contratado.
3. **Real:** validado al cerrar con tiempos, distancias y gastos efectivos.

### Flota propia

La fórmula configurable puede incluir:

```text
costo fijo de uso
+ kilómetros × costo por kilómetro
+ tiempo × costo por hora
+ costo del chofer
+ combustible
+ peajes y estacionamiento
+ espera
+ viáticos y otros autorizados
```

### Proveedor externo

```text
tarifa contractual
+ recargos aplicables
+ espera
+ peajes y estacionamiento
+ extras autorizados
```

En una misión compartida, el costo puede repartirse entre reservas por tiempo, distancia, pasajeros o una fórmula híbrida configurable. Operaciones registra y explica; Contabilidad valida, contabiliza y paga. La visibilidad del costo se controla por rol.

## 11. Indicadores operativos

- puntualidad de recogida y entrega;
- servicios próximos sin asignar;
- aceptación de chofer y proveedor;
- espera, tiempo a bordo y desvío;
- distancia/tiempo en vacío;
- ocupación y utilización del vehículo;
- pasajeros o ingreso por hora;
- costo por servicio, pasajero, kilómetro y hora;
- variación estimado frente a real;
- tasa de externalización;
- desempeño del proveedor;
- no-show, go-show y servicio fallido;
- margen por misión y reserva, visible solo para roles autorizados.

## 12. Permisos y responsabilidades

| Acción | Coordinación/Despacho | Chofer | Proveedor | Contabilidad | Reservaciones |
| --- | --- | --- | --- | --- | --- |
| Crear/componer misión | Sí | No | No | Consulta | Consulta |
| Asignar recurso | Sí | Aceptar/rechazar según política | Aceptar/rechazar oferta | No | No |
| Avanzar ejecución | Sí, con motivo para overrides | Solo flujo permitido | Eventos permitidos por portal/API | No | Consulta |
| Confirmar no-show | Sí | Solicitar/documentar | Documentar | No | Consulta |
| Registrar gasto | Sí | Proponer con evidencia | Reportar según contrato | Validar | No |
| Validar/contabilizar costo | No | No | No | Sí | No |
| Cancelar reserva | Ver regla del origen | No | No | No | Sí, con justificación |

La matriz final depende de los cargos reales y se aplicará en backend, no únicamente ocultando botones.

## 13. Escenarios mínimos de aceptación

1. Una ruta confirmada produce un servicio operativo enlazado sin duplicar la reserva.
2. Dos compartidos compatibles pueden proponerse en una misión; un privado nunca se agrupa.
3. Una excursión con transporte incluido por proveedor no recibe un chofer interno ficticio.
4. Ningún recurso se asigna si incumple capacidad, turno, mantenimiento, licencia o contrato.
5. Una doble asignación concurrente se rechaza o exige resolución explícita.
6. El tablero prioriza servicios de los próximos 60/120 minutos y excepciones.
7. La PWA impide que un chofer vea precios, márgenes, crédito o servicios ajenos.
8. Eventos creados sin conexión se sincronizan una sola vez y en orden válido.
9. Un salto de estado o corrección del despachador conserva motivo e historial.
10. Un no-show conserva llegada, espera, contacto y confirmación requeridos.
11. Un go-show conserva origen, autorización, ejecución, investigación y regularización.
12. Un proveedor rechazado/expirado puede dar paso al siguiente sin perder evidencia.
13. Un reposicionamiento no crea una reserva ni ingreso ficticios.
14. Cada misión muestra estimado, comprometido y real sin mezclarlos.
15. El cierre operativo no genera por sí solo un asiento ni pago sin validación contable.
16. Toda sugerencia de agrupación o asignación explica restricciones y puntaje.
17. El mapa no es necesario para completar las acciones críticas del tablero.
18. La ubicación del chofer solo se captura con autorización y según la política definida.

## 14. Secuencia de construcción aprobada

1. servicio operativo, misión, parada, asignación y evento;
2. torre de control manual;
3. disponibilidad y conflictos de recursos;
4. costos estimados, comprometidos y reales;
5. confirmaciones de proveedores;
6. incidencias, no-show y go-show;
7. sugerencias de agrupación y asignación;
8. cierre y validación integral del back-office operativo;
9. PWA de choferes posterior al MVP interno;
10. optimización, GPS avanzado, ETA predictiva y comunicación al pasajero cuando el negocio lo justifique.

La operación manual, completa y auditable debe funcionar antes de automatizar decisiones.

## 15. Preguntas todavía abiertas

1. ¿Qué tiempos de espera y evidencias exige cada aeropuerto, puerto, hotel, agencia o producto antes de confirmar un no-show?
2. ¿Qué estados puede marcar directamente el chofer y cuáles requieren confirmación del despachador?
3. ¿Puede un chofer rechazar una asignación y qué motivos/escalamiento aplican?
4. ¿Qué licencias, zonas, idiomas, turnos y habilidades determinan la elegibilidad real de cada chofer?
5. ¿Qué límites de ventana, desvío, viaje y proximidad de vuelos permiten agrupar compartidos?
6. ¿Cuál es la cascada inicial de proveedores y cuánto tarda en expirar una oferta?
7. ¿Cómo se calcula el costo por kilómetro/hora, depreciación, combustible y chofer de la flota propia?
8. ¿Cómo se reparte el costo de una misión compartida entre reservas?
9. ¿Qué gastos requieren foto, recibo y aprobación previa o posterior?
10. ¿La primera versión necesita ubicación solo al cambiar estados o seguimiento mientras la PWA está abierta?
11. ¿Qué duración sin conexión debe soportar la PWA y qué teléfonos/navegadores usa la flota?
12. ¿Se requieren firma, fotografía, código o nombre como evidencia de recogida/entrega?

## 16. Referencias de diseño operacional

- Optibus Operations: https://optibus.com/product/operations/
- Optibus Control: https://optibus.com/product/control-monitoring/
- Limo Anywhere DriverAnywhere: https://support.limoanywhere.com/support/solutions/articles/69000882745-how-to-use-driveranywhere-4-0
- Onfleet Task Status: https://support.onfleet.com/hc/en-us/articles/20509786766228-Task-Status
- Google Route Optimization: https://developers.google.com/maps/documentation/route-optimization/overview
- Oracle Transportation Management, Shipment Execution: https://docs.oracle.com/en/cloud/saas/transportation/25c/otmol/configuration/setting_up_otm/shipment_execution.htm
- FTA, Cost Allocation Technology for NEMT: https://www.transit.dot.gov/sites/fta.dot.gov/files/2020-09/Cost-Allocation-Technology-for-Non-Emergency-Medical-Transportation-Final-Report.pdf
