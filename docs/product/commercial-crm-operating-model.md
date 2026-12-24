# Modelo operativo de Comercial/Ventas y CRM turístico

- Estado: diferido a después del MVP por decisión del propietario de 2026-12-24 ([ADR-0029](../decisions/0029-sustituir-codigo-a-medida-por-servicios-de-terceros.md) y [ADR-0030](../decisions/0030-mvp-en-dos-tramos-y-gobernanza-ligera.md)); diseño futuro, implementación no iniciada
- Fecha: 2026-09-24
- Fuente interna principal: `Alcega Travel → Comercial / Ventas → Funciones`
- Alcance: captación, calificación, cotización, seguimiento, cierre, traspaso a Reservas, gestión de agencias y desarrollo comercial

> Nota (2026-12-24): el CRM completo (`M5`, `#36` a `#43`) pasa a después del MVP. Krayin queda descartado y `#184` cerrado ([spike S3](../audits/krayin-spike-2026-12.md)); cuando se retome, el punto de partida será CRM propio según ADR-0029 §5. Este documento permanece como especificación de referencia futura.

Este documento fija la propuesta funcional aprobada para adaptar el CRM de Apollo a la realidad de un tour operador. Está incorporado al plan maestro, pero no autoriza ni inicia implementación.

## 1. Hallazgos verificados en Trello

Tablero verificado: tablero interno de Trello de la empresa (enlace omitido en el repositorio público).

Lista: **Comercial / Ventas**.

Tarjeta de funciones: «Funciones» de la lista Comercial / Ventas.

Tarjetas organizativas relacionadas:

- puestos: tarjeta «Puestos: gerente comercial, agente de ventas».
- superior: tarjeta «Superior: administración / gerente general».
- cobertura mínima: tarjeta «Empleados: mínimo 1 o 2 para cubrir ausencias».

Trello define siete responsabilidades:

1. recibir y calificar consultas de agencias o clientes;
2. preparar cotizaciones y propuestas con tarifas/márgenes autorizados;
3. mantener seguimiento hasta ganar, perder o descartar;
4. negociar y cerrar dentro de límites autorizados;
5. transferir correctamente la venta cerrada a Reservas;
6. gestionar agencias y cuentas importantes;
7. desarrollar nuevas agencias y ventas adicionales.

La estructura registrada contempla **Gerente comercial** y **Agente de ventas**, bajo Administración/Gerencia General, con un mínimo de una persona o dos para cubrir ausencias.

### Límite de responsabilidad confirmado

Comercial/Ventas es dueño de captar, atender, convertir y desarrollar oportunidades. Reservas asume la gestión formal del servicio únicamente después de una venta cerrada y un traspaso correcto.

## 2. Recomendación ejecutiva

No conviene copiar un CRM genérico y llamar `Producto` a cada traslado. Apollo necesita un CRM con dos capas:

- **CRM estándar reutilizable:** cuentas, contactos, leads, oportunidades, actividades, tareas, notas, pipeline, fuentes, campañas y forecast.
- **Extensión turística Apollo:** solicitud de viaje, composición de servicios, opciones de propuesta, tarifas/márgenes autorizados, disponibilidad indicativa, traspaso validado a Reservas y desarrollo de agencias.

La regla estructural más importante será:

```text
Lead opcional
  → Oportunidad comercial
    → Requerimiento turístico
      → Cotización versionada
        → Aceptación formal
          → Traspaso comercial
            → Reserva, solo cuando cumple sus datos mínimos
```

Una cotización no bloquea capacidad ni crea una reserva por sí sola. Antes de convertirla, Apollo revalida tarifa, disponibilidad y restricciones. Si falta titular u otro dato obligatorio, el traspaso permanece pendiente y no se crea una reserva inválida.

## 3. Responsabilidades y capacidades del sistema

| Función del puesto | Capacidad CRM propuesta | Resultado observable |
| --- | --- | --- |
| Recepción y calificación | Inbox comercial, deduplicación, Lead/Oportunidad y ficha de requerimiento turístico | Cada consulta tiene origen, responsable, necesidad, prioridad y próxima acción |
| Cotización y propuesta | Constructor de cotizaciones versionadas conectado al catálogo/tarifario Apollo | Propuesta reproducible con opciones, vigencia, condiciones y aprobación de excepciones |
| Seguimiento | Actividades, planes de seguimiento, SLA, alertas y bandeja `Mi trabajo` | Ninguna oportunidad abierta queda sin dueño ni siguiente actividad |
| Negociación y cierre | Historial, versiones, aprobación de descuento/margen y evidencia de aceptación | El acuerdo aceptado queda congelado y auditable |
| Transferencia a Reservas | Expediente de traspaso con validación y aceptación/rechazo estructurado | Una sola reserva idempotente nace de la versión aceptada cuando cumple mínimos |
| Gestión de agencias/cuentas | Vista 360° de agencia, contactos, contratos, tarifarios, crédito visible y desempeño | Comercial conoce relación, volumen, pipeline, ventas, margen y pendientes sin duplicar Finanzas |
| Desarrollo comercial | Prospección, planes de cuenta, segmentos, campañas controladas, upsell/cross-sell | Nuevas agencias y expansión de cuentas se gestionan como oportunidades medibles |

## 4. Registros principales

### Cuenta comercial

Representa a una agencia, mayorista, OTA, empresa, grupo corporativo u otra organización compradora. Reutiliza la identidad única del módulo compartido de Partes/Contactos; el CRM añade únicamente el perfil comercial.

Datos recomendados:

- tipo y segmento de cuenta;
- mercado, país, idioma y zonas de interés;
- estado de relación: prospecto, evaluación, activa, pausada o inactiva;
- gerente/agente responsable y equipo de respaldo;
- contactos y sus funciones: reservas, comercial, operaciones, facturación y decisión;
- contratos, tarifarios y comisiones aplicables por referencia, no por copia;
- forma de pago, límite/exposición de crédito de solo lectura desde Finanzas;
- volumen, ingreso, margen, frecuencia, cancelaciones e incidencias agregadas;
- última interacción, próxima revisión y oportunidades abiertas.

### Contacto

Persona vinculada a una cuenta o cliente B2C. Puede participar en varias oportunidades y tener un rol distinto en cada una: solicitante, decisor, comprador, facturación o coordinador.

### Lead

Consulta o prospecto todavía no calificado. No toda solicitud debe pasar por Lead:

- una consulta nueva, incompleta o de origen desconocido empieza como Lead;
- una agencia activa que solicita un servicio definido puede crear directamente una Oportunidad;
- spam, duplicados y solicitudes fuera de alcance se clasifican sin inflar el pipeline.

### Oportunidad

Venta potencial calificada con comprador, responsable, valor estimado, probabilidad, fecha prevista de cierre y próxima acción. Puede corresponder a:

- traslado o excursión individual;
- grupo o circuito;
- servicio privado/VIP;
- serie de servicios o programa;
- venta adicional sobre una reserva existente;
- alta/activación de una nueva agencia;
- renovación o renegociación de una cuenta.

### Requerimiento turístico

Captura la necesidad sin convertirla todavía en reserva:

- B2B/B2C y cuenta/contacto solicitante;
- fechas o ventana de viaje;
- adultos, niños, infantes y tamaño de grupo estimado;
- traslados, excursiones, circuitos u otros servicios habilitados;
- zonas, orígenes, destinos, modalidad privada/compartida y nivel VIP;
- alojamiento, vuelos, horarios y pasajeros cuando ya se conozcan;
- idioma, accesibilidad, equipaje y necesidades especiales;
- presupuesto, moneda, fecha límite de respuesta y prioridad;
- información faltante y supuestos de la propuesta.

Los campos se completan progresivamente. Los datos propios de una reserva solo pasan a ser obligatorios al solicitar el traspaso correspondiente.

### Cotización, versión y opción

- Una oportunidad puede tener varias versiones de cotización.
- Una versión puede presentar opciones A/B/C sin crear oportunidades duplicadas.
- Cada opción contiene líneas de servicio provenientes del catálogo y motor de precios Apollo.
- Emitir una versión congela precio, moneda, vigencia, condiciones y desglose. Un cambio crea otra versión; no reescribe la enviada.
- Solo una versión/opción puede quedar aceptada como base del cierre.
- Costo, proveedor y margen permanecen internos y sujetos a permisos.
- La disponibilidad mostrada es indicativa salvo que exista un mecanismo explícito de bloqueo/cupo.

### Actividad

Llamada, correo, reunión, WhatsApp registrado, tarea, solicitud de información, envío de propuesta o revisión interna. Toda oportunidad abierta debe tener una próxima actividad con dueño y fecha.

### Aprobación comercial

Solicitud independiente para excepciones como:

- precio por debajo del piso;
- descuento fuera del rango;
- margen menor al permitido;
- crédito o condición de pago no autorizada;
- servicio/tarifa manual sin tarifario compatible;
- gratuidad comercial;
- vigencia o cancelación especial.

La aprobación conserva solicitante, aprobador, motivo, valores anterior/propuesto, decisión y momento. Aprobar una excepción no modifica directamente una reserva ni crea un pago.

### Solicitud interna de factibilidad

Cuando no exista una tarifa autorizada, el servicio sea especial o dependa de un proveedor, Comercial no inventa precio ni confirma disponibilidad. Genera una solicitud interna a Catálogo/Precios, Operaciones o Proveedores —según la regla— con fecha límite y los requisitos necesarios. La respuesta conserva factibilidad, costo/venta autorizados, vigencia y restricciones; la identidad del proveedor solo se muestra a los roles internos autorizados.

### Traspaso comercial

Expediente que conecta la venta aceptada con Reservas. Estados propuestos:

- borrador;
- pendiente de datos;
- listo para enviar;
- enviado a Reservas;
- requiere corrección;
- aceptado;
- convertido;
- cancelado.

Comercial conserva responsabilidad hasta que Reservas acepta el expediente. La conversión es idempotente: un reintento no puede crear otra reserva.

## 5. Pipeline recomendado

No se mezclará la fase del trabajo con el resultado terminal o la siguiente actividad.

### Fases abiertas

| Fase | Propósito | Gate de salida |
| --- | --- | --- |
| 1. Entrada nueva | Registrar consulta, fuente, comprador y responsable | Contacto inicial realizado o clasificado |
| 2. Calificación | Confirmar necesidad, viabilidad básica, momento y autoridad | Oportunidad válida o descalificada/nurture |
| 3. Diseño y cotización | Componer servicios, recopilar datos/supuestos y resolver factibilidad | Versión autorizada lista para emitir |
| 4. Propuesta enviada | Registrar versión, destinatarios y vencimiento | Respuesta o seguimiento programado |
| 5. Negociación | Resolver dudas y versionar cambios | Aceptación formal o cierre negativo |
| 6. Aceptada / traspaso | Completar expediente y datos mínimos | Reservas acepta o devuelve con motivos |

La aprobación es un subestado condicional dentro de diseño/cotización, no una columna que todas las oportunidades deban atravesar.

### Resultados terminales

- **Ganada/convertida:** Reservas aceptó y la conversión quedó enlazada.
- **Perdida:** existía oportunidad real, pero no se concretó; exige motivo.
- **Descalificada:** nunca cumplió los criterios mínimos; exige motivo.
- **Nurture:** potencial válido sin decisión próxima; exige fecha de reactivación.
- **Cancelada por cliente/agencia:** aceptación o proceso retirado; conserva evidencia.

`Sin respuesta` no debe ser un destino permanente. Puede ser una razón de pérdida después del plan de seguimiento y una decisión humana.

### Ejes separados

- fase del pipeline;
- resultado abierto/ganado/perdido/descalificado/nurture;
- prioridad;
- probabilidad/forecast;
- salud: al día, sin próxima acción, vencida o bloqueada;
- estado de cotización;
- estado de aprobación;
- estado de factibilidad/disponibilidad;
- estado de traspaso.

## 6. Flujo operativo general

```mermaid
flowchart LR
    IN[Consulta o prospección] --> DD[Identificar y deduplicar]
    DD --> Q{¿Demanda calificada?}
    Q -- No --> N[Descalificar o nurture]
    Q -- Sí --> O[Oportunidad + requerimiento turístico]
    O --> S[Diseño de servicios y escenarios]
    S --> P[Precio, factibilidad y margen desde Apollo]
    P --> A{¿Excepción?}
    A -- Sí --> AP[Aprobación comercial]
    A -- No --> V[Cotización versionada]
    AP --> V
    V --> F[Seguimiento y negociación]
    F --> R{Resultado}
    R -- Perdida --> L[Motivo + aprendizaje]
    R -- Nurture --> N
    R -- Aceptada --> H[Traspaso a Reservas]
    H --> C{¿Datos mínimos completos?}
    C -- No --> X[Corrección por Comercial]
    X --> H
    C -- Sí --> B[Crear reserva idempotente]
    B --> RO[Reservas asume]
    RO --> VIEW[CRM recibe resumen de solo lectura]
    VIEW --> UP[Postventa, reactivación y upsell]
```

## 7. Variantes por tipo de venta

### Agencia B2B activa

1. identificar automáticamente cuenta y contacto sin crear duplicados;
2. crear Oportunidad directamente si la necesidad está clara;
3. cargar tarifario, comisión/net rate, crédito y referencia de agencia aplicables;
4. cotizar y seguir;
5. aceptar y transferir comprador, contacto, referencia, condiciones y pasajeros disponibles;
6. Reservas valida los campos obligatorios y asume.

### Cliente B2C nuevo

1. crear Lead y verificar contacto/consentimiento;
2. calificar necesidad y convertir a Oportunidad;
3. cotizar precio B2C y condición de pago;
4. al aceptar, exigir titular y el contacto mínimo correspondiente al servicio;
5. transferir a Reservas sin crear una agencia artificial.

### Prospección de una nueva agencia

1. crear cuenta prospecto y contactos por rol;
2. aplicar plan de actividades de prospección;
3. registrar mercados, volumen potencial, necesidades y decisión;
4. completar evaluación/contrato/tarifario/condiciones mediante los módulos dueños;
5. activar la cuenta y abrir oportunidades de servicio.

El alta de agencia no concede crédito, tarifa especial ni permiso de reservar automáticamente; cada autorización tiene su dueño.

### Grupo o circuito

- Una oportunidad mantiene un expediente maestro y varias líneas/fechas.
- La propuesta puede contener alternativas y supuestos de cupo.
- La aceptación puede producir varios traspasos/reservas vinculados a una misma venta maestra.
- La división debe ser explícita e idempotente; no se copia el grupo como una reserva plana.

### Upsell o venta adicional

- Puede originarse desde una cuenta, una reserva o una señal postventa.
- Se crea una nueva oportunidad enlazada.
- Si se acepta agregar una ruta/excursión a una reserva existente, CRM solicita el caso de uso de Reservaciones; nunca escribe la tabla de la reserva.

## 8. Módulos recomendados

### 1. Inbox comercial y captura

- entrada manual, correo, formulario, API y futuros canales aprobados;
- fuente/campaña y fecha de primera recepción;
- búsqueda de duplicados por teléfono, correo, dominio, cuenta y referencia;
- sugerencia de coincidencias, sin fusiones automáticas destructivas;
- asignación por reglas, carga, mercado, idioma o cuenta.

### 2. Cuentas, agencias y contactos 360°

- perfil B2B/B2C unificado con roles de contacto;
- contratos/tarifarios/crédito referenciados desde sus módulos dueños;
- actividad, oportunidades, reservas y resultados agregados;
- jerarquía matriz/sucursal y cuentas relacionadas;
- plan de cuenta, salud y próxima revisión.

### 3. Leads, oportunidades y requerimiento turístico

- formularios progresivos por tipo de venta;
- pipeline, propietarios, equipos, prioridad y forecast;
- criterios explícitos de calificación;
- productos/servicios interesados y datos turísticos;
- motivos estructurados de pérdida/descalificación.

### 4. Actividades y comunicaciones

- próxima actividad obligatoria;
- planes por nueva agencia, B2C, grupo, VIP, propuesta y postventa;
- correo y comunicaciones enlazadas a la cronología;
- plantillas aprobadas y control de consentimiento;
- SLA de primera respuesta, seguimiento y escalamiento;
- calendario laboral, recepción fuera de horario y reasignación de respaldo para las ausencias.

### 5. Cotización turística

- opciones, paquetes y líneas de traslado/excursión;
- consumo del catálogo/tarifario común;
- versiones inmutables después de emitir;
- moneda, impuestos, vigencia, política y condiciones;
- estado de disponibilidad: no verificada, indicativa, verificada, retenida hasta una fecha o agotada;
- desglose externo separado del costo/margen interno;
- PDF/correo y evidencia de aceptación.

### 6. Reglas comerciales y aprobaciones

- pisos de margen, bandas de descuento y límites por rol;
- excepciones con doble control cuando corresponda;
- tarifas manuales y condiciones especiales auditadas;
- matriz por operador, cuenta, producto, moneda y monto.

### 7. Traspaso a Reservas

- checklist por traslado/excursión/grupo;
- validación de titular, contacto, pasajeros, comprador, servicio, precio y condición de cobro;
- aceptación o devolución estructurada por Reservas;
- creación idempotente y enlaces bidireccionales;
- resumen posterior de solo lectura para Comercial.

### 8. Desarrollo de cuentas y analítica

- prospección, planes de cuenta y cadencias;
- segmentación y oportunidades de cross-sell/upsell;
- revisión de cuentas importantes;
- pipeline, forecast, conversión, velocidad, margen y atribución;
- campañas solo con consentimiento y sin convertir el CRM en una plataforma masiva de marketing en el MVP.

## 9. Reutilización tecnológica recomendada

| Fuente | Reutilizar/adaptar | No adoptar como autoridad |
| --- | --- | --- |
| Atomic CRM | Componentes/patrones de contactos, compañías, tareas, notas, activity feed, deals, filtros y kanban | Supabase, tablas o API como segundo backend |
| Krayin | Referencia histórica de paquetes (Activity, Contact, Lead, Attribute, Workflow); evaluado y descartado como sistema en `#184` (`docs/audits/krayin-spike-2026-12.md`) | No adoptar como sistema ni copiar código copyleft/duplicado |
| Frappe CRM | Referencia para Lead→Deal, organización con múltiples contactos, timeline, asignación y forecast | Incorporar otro backend o asumir compatibilidad de licencia/stack sin auditoría |
| Odoo CRM | Referencia para próxima actividad, planes de actividades y disciplina del pipeline | Copiar módulos o mezclar su ORM con Apollo |
| Rezdy | Referencia turística para agentes, tarifas negociadas, comisiones, forma de pago, referencia y atribución por canal | Usarlo como sistema maestro o copiar su lógica propietaria literalmente |
| AureusERP | Identidad, partes/contactos, cotización/orden y efectos financieros que el spike ratifique | Modificar el núcleo para incrustar reglas turísticas |

Atomic es la mejor base visual ya aprobada, pero Apollo necesita extender su modelo de `deal` con requerimiento turístico, cotización versionada, aprobaciones y traspaso. Krayin es especialmente valioso como referencia modular para cotizaciones, actividades, atributos y workflows.

## 10. Propiedad de datos e integración

| Dato/proceso | Dueño | Consumidores |
| --- | --- | --- |
| Persona, empresa/agencia y contacto canónico | Servicio compartido de Partes respaldado por el núcleo aprobado | CRM, Reservas, Finanzas, Operaciones |
| Perfil, lead, oportunidad, actividad y forecast | CRM Comercial | Gerencia; Reservas solo durante traspaso |
| Producto, ruta, excursión, tarifario y reglas de precio | Catálogo/Precios | CRM y Reservas |
| Cotización y aprobación comercial | CRM Comercial | Reservas y Finanzas como evidencia |
| Reserva, titular, pasajeros y voucher | Reservaciones | CRM en resumen; Operaciones/Finanzas según permiso |
| Misión, asignación y estado operativo | Operaciones | CRM/Reservas en resumen de solo lectura |
| Crédito, pago, factura, reembolso y asiento | Finanzas/Aureus | CRM/Reservas en proyecciones autorizadas |

### Eventos/contratos principales

- `CommercialInquiryReceived`
- `LeadQualified`
- `OpportunityCreated`
- `CommercialFeasibilityRequested/Resolved`
- `QuoteIssued`
- `CommercialExceptionRequested/Approved/Rejected`
- `QuoteAccepted`
- `BookingHandoffSubmitted/Returned/Accepted`
- `ReservationCreated`
- `ReservationCompleted/Cancelled`
- `InvoicePaid/CreditBlocked`, solo como proyección autorizada

Los eventos no llevan notas internas innecesarias ni PII completa. Cada consumidor recibe únicamente lo que necesita.

## 11. Automatizaciones con guardrails

### Automáticas y seguras para el MVP

- detectar posibles duplicados y pedir confirmación;
- asignar por carga/regla y escalar si no se atiende;
- calcular SLA de primera respuesta y antigüedad por fase;
- calcular SLA sobre el calendario laboral aprobado y señalar entradas fuera de horario;
- exigir próxima actividad en oportunidades abiertas;
- alertar cotizaciones próximas a vencer y oportunidades estancadas;
- generar checklist de traspaso según tipo de servicio;
- crear la reserva de forma idempotente después de aceptación de Reservas;
- generar tareas postventa después de servicio completado.

### Siempre con decisión humana inicialmente

- fusionar cuentas/contactos;
- aceptar o descartar un lead;
- cambiar precio, descuento o margen fuera de política;
- marcar ganada/perdida;
- aprobar crédito/gratuidad;
- seleccionar automáticamente una propuesta compleja;
- enviar campañas o mensajes masivos;
- alterar una reserva ya transferida.

La IA futura puede extraer requisitos de correos o sugerir respuestas como borrador, pero una persona debe validar fechas, pasajeros, servicio, precio y aceptación antes de convertir.

## 12. Roles y permisos mínimos

| Acción | Agente de ventas | Gerente comercial | Reservas | Finanzas | Operaciones |
| --- | --- | --- | --- | --- | --- |
| Crear/calificar oportunidad | Sí, propias/asignadas | Sí, todas | Consulta de traspaso | No | No |
| Emitir cotización dentro de política | Sí | Sí | Consulta | Consulta autorizada | No |
| Aprobar descuento/margen excepcional | No | Según matriz | No | Participa si afecta crédito/pago | No |
| Marcar aceptación y enviar traspaso | Sí, con evidencia | Sí | Recibir/devolver/aceptar | Consulta | No |
| Crear/modificar reserva | No | No | Sí | Según permisos financieros | Solo campos/estados operativos propios |
| Cambiar crédito/reembolsar | No | No | No | Sí | No |
| Ver costo/proveedor/margen | Según nivel | Sí | Según necesidad | Sí | Según necesidad |
| Administrar pipeline/reglas | No | Sí | No | No | No |

La ausencia de un agente no cambia la propiedad del registro: debe existir reasignación temporal y cola compartida para garantizar cobertura.

## 13. Pantallas prioritarias

1. **Mi trabajo:** entradas nuevas, SLA por vencer, actividades vencidas, propuestas sin respuesta, aprobaciones y traspasos devueltos.
2. **Inbox comercial:** consulta original, coincidencias y clasificación rápida.
3. **Pipeline:** kanban y tabla intercambiables, filtros por B2B/B2C, responsable, producto, mercado, fecha y salud.
4. **Workspace de oportunidad:** cronología a la izquierda; requerimiento, cotizaciones, aprobaciones y próxima acción en contexto.
5. **Constructor de propuesta:** opciones/líneas, precio, margen interno, condiciones, disponibilidad y comparación de versiones.
6. **Traspaso a Reservas:** checklist visible, campos faltantes, diff contra la cotización y estado de aceptación.
7. **Cuenta 360°:** contactos, actividad, oportunidades, reservas agregadas, desempeño, crédito visible y plan de crecimiento.
8. **Panel gerencial:** pipeline, forecast, aging, conversión, margen, cuentas, fuentes y calidad del traspaso.

## 14. Métricas recomendadas

### Velocidad y disciplina

- tiempo a primera respuesta;
- tiempo de calificación;
- tiempo de preparación de propuesta;
- duración por fase y ciclo total;
- oportunidades abiertas sin próxima actividad;
- cotizaciones vencidas o sin seguimiento.

### Conversión y valor

- Lead→Oportunidad, Oportunidad→Cotización y Cotización→Ganada;
- tasa de ganancia por agencia, canal, agente, mercado y tipo de servicio;
- importe y margen ganado, perdido y ponderado;
- descuento y fuga de margen;
- motivos de pérdida/descalificación.

### Turismo y cuentas

- ventas/reservas por agencia, B2B/B2C, producto, ruta, zona y temporada;
- repetición, cross-sell y upsell;
- cuentas nuevas activadas y tiempo hasta primera venta;
- concentración de ingresos/margen por cuenta;
- calidad del traspaso: devoluciones, campos faltantes y tiempo hasta reserva;
- diferencia entre valor cotizado, reservado, facturado y cobrado sin confundirlos.

El forecast usa reglas de probabilidad por fase y puede admitir override justificado. Una cotización no se contabiliza como ingreso confirmado.

## 15. Secuencia de construcción recomendada

1. cuentas/contactos canónicos, deduplicación y permisos;
2. Lead/Oportunidad, requerimiento turístico y actividades;
3. pipeline, `Mi trabajo`, SLA y motivos terminales;
4. cotización versionada conectada a catálogo/precios;
5. aprobación de excepciones y evidencia de aceptación;
6. traspaso validado e idempotente a Reservas;
7. cuenta 360° y métricas de pipeline/calidad;
8. prospección, planes de cuenta, postventa y upsell;
9. canales automáticos e IA asistida únicamente después de validar gobernanza y calidad.

## 16. Escenarios mínimos de aceptación

1. Una agencia activa con solicitud definida crea una oportunidad sin lead artificial.
2. Una consulta nueva incompleta permanece como lead hasta calificación.
3. El sistema sugiere duplicados, pero no fusiona sin confirmación autorizada.
4. Toda oportunidad abierta tiene responsable y próxima actividad, o aparece como excepción.
5. Una propuesta emitida no se sobrescribe; el cambio crea una versión nueva.
6. Un descuento fuera de política no puede enviarse sin aprobación registrada.
7. Un servicio sin tarifa autorizada genera una solicitud de factibilidad y no un precio libre silencioso.
8. Una cotización diferencia disponibilidad indicativa de cupo retenido/confirmado.
9. Una cotización aceptada no crea una reserva si falta titular u otro requisito obligatorio.
10. Reservas puede devolver el traspaso con motivos estructurados sin perder el acuerdo.
11. Reintentar un traspaso aceptado no crea dos reservas.
12. Comercial no modifica directamente una reserva ya transferida.
13. El cliente/agencia nunca ve costo, margen, proveedor ni notas internas.
14. Marcar una oportunidad perdida exige motivo; nurture exige fecha futura.
15. Una venta adicional a una reserva usa el contrato de Reservaciones y conserva ambos historiales.
16. Crédito, pagos, facturas y reembolsos se consultan desde Finanzas, no se duplican en CRM.
17. Los reportes distinguen cotizado, aceptado, reservado, facturado y cobrado.
18. La ausencia de un agente permite reasignación controlada sin perder dueño ni actividad.

## 17. Preguntas para aprobación posterior

1. ¿Cuándo una consulta se considera calificada: datos mínimos, presupuesto, autoridad, fechas, viabilidad u otra combinación?
2. ¿Cuáles son los tiempos de primera respuesta y seguimiento para agencia activa, B2C, grupo, VIP y nueva agencia?
3. ¿Qué canales entran en el MVP y cuáles solo registran actividad manualmente?
4. ¿Qué descuentos, pisos de margen, gratuidades y condiciones requieren aprobación y de quién?
5. ¿La venta se marca `Ganada` al recibir aceptación o solo cuando Reservas acepta el traspaso? La propuesta recomienda lo segundo y muestra `Aceptada` mientras tanto.
6. ¿Qué evidencia formal de aceptación es válida: correo, firma, referencia, pago, WhatsApp registrado u otra?
7. ¿Qué datos mínimos exige Reservas por tipo de servicio antes de aceptar el expediente?
8. ¿Cómo se gestionan cotizaciones de grupo cuando todavía no existen nombres/titular definitivo?
9. ¿Quién puede ver costo, proveedor y margen dentro de Comercial?
10. ¿Cómo se calculan comisiones internas del vendedor y comisiones/net rates de la agencia sin mezclarlas?
11. ¿Qué motivos normalizados de pérdida, descarte y devolución de traspaso necesita Alcega?
12. ¿Qué cuentas se consideran estratégicas y con qué frecuencia deben revisarse?
13. ¿Quién responde solicitudes de factibilidad y en qué plazo según traslado, excursión, grupo o servicio especial?

## 18. Fuentes externas y adaptación

- Atomic CRM ofrece contactos, compañías, tareas, notas y deals mediante API, y permite configurar etapas/categorías; Apollo reutilizará patrones/componentes, no su backend Supabase: https://marmelab.com/atomic-crm/doc/developers/atomic-crm-api/ y https://marmelab.com/atomic-crm/doc/developers/customizing/
- Krayin separa Activity, Contact, Lead, Quote, Attribute, Automation y ACL en paquetes; sirve solo como referencia histórica de límites modulares (descartado en `#184`; no se copia su código): https://devdocs.krayincrm.com/2.2/architecture/packages.html
- Frappe CRM conserva comunicaciones al convertir Lead→Deal, soporta múltiples contactos por organización/deal, forecast, motivos de pérdida y asignación por rotación/carga: https://docs.frappe.io/crm/deal, https://docs.frappe.io/crm/organization y https://docs.frappe.io/crm/assignment-rule
- Odoo modela actividades y planes de seguimiento encadenables; Apollo adapta la disciplina de próxima acción sin copiar el módulo: https://www.odoo.com/documentation/19.0/applications/sales/crm/optimize/utilize_activities.html
- Rezdy distingue tarifas generales/negociadas, comisión, forma de pago, permisos del agente y atribución por canal; Apollo usa estos conceptos como referencia turística: https://support.rezdy.com/hc/en-us/articles/19867796105756-Marketplace-Set-Up-4-How-To-Find-and-Add-Agents, https://support.rezdy.com/hc/en-us/articles/19867827591580-What-Are-the-Differences-Between-Marketplace-Negotiated-Rates y https://support.rezdy.com/hc/en-us/articles/19867732620828-Reports-Channels
