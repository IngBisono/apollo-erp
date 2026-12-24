# Reglas de negocio del módulo de Reservaciones

- Estado: reglas del MVP confirmadas; quedan preguntas P1 que no bloquean la preconstrucción
- Fecha: 2026-09-27
- Alcance: traslados, excursiones, calendario, voucher, historial y acciones permitidas

Este documento traduce los requisitos operativos a reglas verificables. No representa todavía un esquema definitivo de base de datos ni autoriza implementación.

## 1. Concepto general

Apollo tendrá **un único módulo de Reservaciones**. Antes de introducir datos, el usuario deberá elegir exactamente uno de estos tipos:

1. **Traslado**
2. **Excursión**

La selección carga el formulario correspondiente. Una reserva no puede cambiar silenciosamente de tipo después de guardarse; cualquier conversión futura deberá definirse como una acción explícita y auditada.

## 2. Cabecera común de la reserva

### Campos y reglas

| Campo | Regla |
| --- | --- |
| Código de reserva | Generado automáticamente al guardar. Debe ser único y estable. |
| Tipo | Obligatorio: traslado o excursión. |
| Titular principal | Obligatorio. Ninguna reserva puede guardarse sin titular. Es el nombre principal bajo el que se identifica la reserva. |
| Correo electrónico | Disponible como forma de contacto. |
| Teléfono | Disponible como forma de contacto. |
| Adultos | Cantidad entera no negativa. |
| Niños | Cantidad entera no negativa y sujeta a restricciones del producto. |
| Infantes | Cantidad entera no negativa y sujeta a restricciones del producto. |
| Idioma | Opcional; sirve para preparación operativa o del representante. |
| Miembros/pasajeros | Lista opcional de miembros con nombre, aplicable a traslados y excursiones. |
| Observaciones públicas | Visibles en el voucher. |
| Observaciones internas | Solo para empleados autorizados; nunca aparecen en voucher o salida externa. |

### Miembros de la reserva

- La lista de miembros es opcional. Cada miembro registrado se guarda por separado y lleva nombre.
- Si existen, el voucher los presenta separados de forma legible, inicialmente por comas.
- Si no existen, el campo `Miembros` del voucher muestra `—`.
- El conteo de adultos, niños e infantes es independiente de que se hayan escrito todos los nombres.

## 3. Canal comercial y atribución de la venta

El sistema debe separar conceptos que hoy podrían confundirse:

### Canal de venta

- **B2B / agencia o compañía colaboradora**.
- **B2C / venta directa**.

### Solicitante y vendedor

| Caso | Datos requeridos/permitidos |
| --- | --- |
| Agencia | Seleccionar la agencia y, dentro de sus empleados/contactos activos, quién envió la solicitud. |
| Representante interno | Seleccionar un representante registrado de Apollo/Alcega para atribuir la venta. |
| Oficina/venta directa | Marcar que la solicitud llegó directamente a oficina, sin atribuirla a agencia o representante. |

El contacto de una agencia y el representante interno son entidades distintas; no deben almacenarse como texto libre si ya existen en sus catálogos.

### Referencia de agencia

Cada agencia tendrá una política configurable:

- **Obligatoria:** la reserva B2B no se guarda sin referencia.
- **Opcional:** se permite registrarla, pero no bloquea.
- **No utilizada:** el campo se oculta o desactiva.

La referencia externa de agencia no reemplaza el código interno generado por Apollo.

## 4. Condición de cobro y estado financiero

No se almacenará todo en una sola etiqueta. Se separan:

### Responsable/condición comercial

- crédito a la agencia para cobro posterior;
- servicio prepagado por la agencia;
- pago a cargo del pasajero;
- venta directa pagada o por cobrar;
- gratuidad/servicio gratuito.

### Movimientos de pago

Cada pago agregado deberá conservar como mínimo importe, moneda, fecha, método, usuario y referencia cuando aplique. La acción rápida `Agregar pago` evita editar toda la reserva.

### Estado financiero mostrado

- pendiente;
- crédito;
- pagado, cuando los pagos aplicados cubran el total exigible;
- gratuidad;
- reembolsado, únicamente como resultado de una acción autorizada de Contabilidad.

El estado mostrado debe ser una proyección de la condición comercial y los movimientos, no un texto que cualquier usuario pueda cambiar libremente. Finanzas admite pagos parciales de facturas para generalizar el producto; cualquier reembolso, total o parcial, pertenece a Contabilidad y no se ejecuta desde Reservaciones.

## 5. Reservas de traslado

El correo y el teléfono son opcionales para traslados; pueden faltar ambos.

### Itinerario con múltiples rutas

- El contrato de traslado del Tramo 1 admite de 1 a 20 rutas ordenadas y clasifica cada una según los tipos de lugar en su fecha de negocio.
- Cada ruta puede heredar o sobrescribir el encargado y el conjunto de pasajeros. Las tarifas se calculan con los pasajeros efectivos. Las rutas locales e interpuerto requieren tarifa pendiente.
- Las rutas no tienen que ser continuas. Se permite `A → B` y luego `C → D` si el pasajero resuelve `B → C` por su cuenta.
- Cada ruta conserva su fecha/hora de servicio, origen, destino, modalidad, clasificación, pasajeros aplicables, tarifa y datos operativos relacionados.
- Agregar, eliminar o modificar rutas se realiza dentro de `Editar reserva`; no existe una acción rápida independiente para agregar rutas.
- Una ruta no tiene estado de suspensión ni se pone en pausa de forma individual. Eliminarla al editar crea una nueva revisión y conserva la versión anterior en el historial.

### Herencia y modificación por ruta

Por defecto, una ruta hereda:

- titular principal;
- adultos, niños e infantes de la reserva;
- contacto y contexto comercial cuando corresponda.

Cada ruta puede activar una sustitución explícita para:

- encargado/titular del tramo;
- adultos, niños e infantes aplicables al tramo.

La sustitución solo afecta esa ruta y su tarifa. No cambia el titular principal ni los totales originales de la reserva. La interfaz debe mostrar claramente cuándo una ruta usa datos heredados o sobrescritos.

### Clasificación automática de la ruta

La clasificación se deriva de los tipos de origen y destino:

| Origen | Destino | Clasificación automática |
| --- | --- | --- |
| Aeropuerto o puerto marítimo | Alojamiento | Llegada |
| Alojamiento | Aeropuerto o puerto marítimo | Salida |
| Alojamiento | Alojamiento | Interhotel/local |
| Alojamiento | Lugar de interés | Interhotel/local |
| Lugar de interés | Alojamiento | Interhotel/local |
| Aeropuerto | Puerto marítimo | Interpuerto |
| Puerto marítimo | Aeropuerto | Interpuerto |

Las combinaciones no incluidas no deben clasificarse silenciosamente. Se mostrarán como combinación no definida hasta decidir si se bloquean o admiten una clasificación manual autorizada.

### Modalidad

Cada ruta se marca como:

- privada; o
- compartida.

Los servicios privados no pueden agruparse automáticamente en Operaciones.

### Resolución de tarifas

Al elegir modalidad, Apollo solo muestra tarifarios compatibles con esa modalidad. La búsqueda de tarifa debe considerar como mínimo:

- agencia/cliente directo y su catálogo aplicable;
- origen, destino o zonas tarifarias;
- modalidad privada/compartida;
- vigencia y moneda;
- cantidades de pasajeros de la ruta, incluidas sus sustituciones;
- unidad de cobro y recargos configurados.

El cálculo es automático y debe mostrar un desglose explicable. Cambiar modalidad, ruta, fecha, agencia o pasajeros vuelve a evaluar las opciones. Nunca debe usarse una tarifa incompatible solo porque exista en el catálogo.

Las tarifas por persona, de traslado o de excursión, declaran su importe de niño y de infante. `0.00` significa gratis y es distinto de «sin declarar». Si viajan niños o infantes y su importe no está declarado, el total queda pendiente de regla; Apollo nunca inventa un descuento.

Si no existe una tarifa autorizada, Reservaciones puede confirmar el servicio después de una advertencia y una confirmación adicional. La ruta queda marcada como `tarifa pendiente`, aparece en una bandeja visible para el encargado de tarifarios y conserva su importe vacío hasta que se registre el precio acordado. Esta excepción no escala automáticamente a Administración y nunca inventa un valor.

La tarifa finalmente asociada queda congelada en la revisión de esa reserva. Un cambio posterior del tarifario no recalcula silenciosamente reservas existentes; cualquier modificación crea una revisión auditable.

## 6. Reservas de excursión

### Requisitos mínimos

Una reserva de excursión no se guarda sin:

- titular principal;
- al menos un medio de contacto: correo o teléfono;
- excursión;
- fecha;
- cantidades de adultos, niños e infantes según las reglas del producto.

### Horario/turno y recogida

- La excursión presenta sus turnos u horarios preconfigurados.
- Seleccionar un turno precarga la hora de recogida.
- La hora permanece protegida contra edición accidental.
- Para cambiarla, el usuario activa explícitamente `Modificar hora de recogida`; el cambio queda auditado.

### Lugar de recogida

- Al seleccionar alojamiento, excursión y proveedor aplicable, se precarga el punto de recogida configurado: lobby, meeting point, entrada exterior u otra instrucción.
- El valor puede incluir instrucciones visibles para el pasajero.
- Para alterarlo, el usuario activa explícitamente `Modificar lugar de recogida`; el cambio queda auditado.
- Cambiar de proveedor debe volver a evaluar el acceso al hotel y el punto sugerido.
- La identidad interna del proveedor nunca aparece en el voucher del cliente.

### Detalles adicionales

Existe un campo libre alfanumérico `Detalles` para información de muestreo. No participa en disponibilidad, precio ni cálculos.

### Disponibilidad y restricciones

- Cada excursión define días disponibles y, cuando corresponda, fechas/temporadas, turnos y cupos.
- Apollo no permite guardar una reserva para un día no disponible.
- Las restricciones por edad o tipo de pasajero son configurables por excursión/variante.
- Si una actividad no permite niños y `Niños > 0`, el guardado se bloquea y el error se muestra junto al campo `Niños`, explicando la restricción.
- La tarifa se calcula automáticamente según comprador, fecha, turno, cantidades, unidad facturable y reglas vigentes.
- Una tarifa de excursión se cobra por persona, por grupo con un máximo de pasajeros o por unidad con una capacidad. Por unidad se cobran al menos las unidades que cubren a todos los pasajeros.
- Dentro del mismo comprador, moneda, unidad de cobro y nombre de la unidad, la tarifa de un turno prevalece sobre la que vale para todos los turnos.

## 7. Vista principal de Reservaciones

### Calendario

- La vista inicial es un calendario.
- Un día se puede expandir para mostrar sus servicios.
- La reserva de traslado debe poder representarse en las fechas de sus rutas; la regla exacta para reservas multifecha queda pendiente.
- Desde la reserva seleccionada en el calendario se ofrecen, según estado y permisos, `Editar`, `Imprimir`, `Suspender`, `Reactivar` y `Cancelar`; `Reactivar` solo aparece para una reserva suspendida y `Suspender` solo para una activa elegible.
- Una reserva suspendida conserva su referencia en la fecha original con una etiqueta inequívoca, queda fuera de conteos operativos activos y también aparece en una bandeja de pendientes de reprogramación.

### Información rápida

Todas las filas/tarjetas muestran:

- código de reserva;
- titular;
- hora relevante del servicio;
- etiqueta de estado operativo;
- etiqueta de estado financiero.

Para excursiones se añade:

- nombre de excursión;
- lugar de recogida resumido cuando haya espacio.

Para traslados se añade:

- clasificación: llegada, salida, interhotel/local o interpuerto;
- modalidad privada/compartida;
- ruta resumida, por ejemplo `Sunset Coco Punta Cana → PUJ`.

### Búsqueda

La pantalla tendrá un selector de criterio, una barra de búsqueda y una acción explícita de buscar. Criterios iniciales:

- código de reserva;
- titular;
- origen;
- destino;
- origen y destino;
- operador/agencia;
- número de ticket;
- vendedor/contacto de agencia/representante.

Los criterios deben ser ampliables por configuración o por nuevas versiones sin reconstruir la pantalla.

## 8. Detalle rápido y acciones

Seleccionar una reserva abre una ventana emergente con apariencia de pseudo-voucher y todos los datos relevantes.

### Acciones comunes

- editar los datos permitidos;
- abrir historial;
- generar/imprimir voucher PDF;
- agregar pago;
- suspender la reserva completa como pendiente de reprogramación, con motivo opcional;
- cancelar con justificación obligatoria.

En traslados, agregar, modificar o eliminar rutas forma parte de `Editar reserva`. No existe una acción de suspender ruta ni una acción rápida `Agregar ruta`. En excursiones tampoco existe el concepto de ruta.

## 9. Propiedad de estados y permisos

### Estado de vigencia de la reserva

La vigencia comercial de la reserva se mantiene separada de la ejecución operativa y del estado financiero:

- **Activa:** participa en planificación, operación y evaluación de facturación según las demás reglas aplicables.
- **Suspendida · pendiente de reprogramación:** la reserva completa queda temporalmente fuera de la operación y de la facturación hasta que se edite y reactive.
- **Cancelada:** cancelación definitiva; no se reactiva. Si el pasajero vuelve a solicitar el servicio, se crea una nueva reserva vinculada a la cancelada cuando sea necesario conservar la relación.

#### Suspensión y reactivación

- Suspender afecta la reserva completa, nunca una ruta individual.
- El motivo de suspensión es opcional. La auditoría siempre conserva actor y momento, aunque el usuario no escriba una explicación.
- La suspensión no borra rutas, pasajeros, precios, pagos, crédito, documentos ni historial.
- Los servicios operativos futuros derivados de la reserva se retiran del despacho activo mediante el contrato con Operaciones; sus asignaciones y eventos previos permanecen trazables.
- Para reactivar, el usuario edita la reserva con la nueva fecha, hora, ruta, excursión o turno que corresponda y ejecuta `Reactivar`.
- Reactivar crea una nueva revisión y vuelve a validar disponibilidad, restricciones, tarifa y compatibilidad operativa antes de devolver la reserva al estado activo.
- Si la reserva continúa sin fecha nueva, permanece suspendida; editar datos por sí solo no la reactiva.
- Una reserva en curso, completada o no-show no puede suspenderse como mecanismo retroactivo.

#### Cancelación definitiva

- Cancelar exige una justificación obligatoria.
- La cancelación no borra la reserva ni su historial y no puede utilizarse como pausa temporal.
- Una reserva cancelada no admite `Reactivar`; cualquier servicio posterior nace como una reserva nueva, relacionada con la anterior cuando corresponda.

### Estado operativo de los servicios

Estados visibles previstos:

- pendiente;
- confirmado;
- en curso;
- completado/culminado;
- no-show;
- go-show cuando aplique;
- cancelado.

El área de Reservaciones **no puede** mover libremente una reserva entre pendiente, confirmado, en curso, completado o no-show. Esos cambios pertenecen a Operaciones o a automatizaciones controladas por ese módulo.

Reservaciones cambia la vigencia de la reserva mediante `Suspender`, `Reactivar` o `Cancelar`; no edita directamente el estado operativo de los servicios. Operaciones recibe el cambio de vigencia y ajusta sus servicios mediante transiciones auditadas.

### Estado financiero

Reservaciones puede:

- definir crédito, prepago, pago por pasajero o gratuidad al crear/editar;
- agregar un pago autorizado;
- conseguir que la reserva aparezca como pagada cuando el total esté cubierto.

Reservaciones no puede aplicar reembolsos. Solo Contabilidad puede registrar o aprobar un reembolso.

Las reservas `Suspendida · pendiente de reprogramación` y `Cancelada` no son elegibles para generar nuevos candidatos facturables ni para entrar en una consolidación. Suspender o cancelar no anula automáticamente facturas, pagos, créditos o anticipos existentes; cualquier corrección financiera posterior pertenece a Contabilidad y conserva su trazabilidad.

## 10. Historial y restauración

Cada modificación conserva:

- fecha y hora;
- usuario/actor;
- campo o conjunto modificado;
- valor anterior;
- valor nuevo;
- motivo cuando la acción lo requiera.

La acción `Restaurar versión`:

1. muestra una comparación antes de confirmar;
2. exige confirmación explícita;
3. crea una nueva revisión con los valores restaurados;
4. nunca borra versiones anteriores;
5. no revierte silenciosamente pagos, facturas, reembolsos ni eventos operativos ya ejecutados;
6. respeta la propiedad de estados: Reservaciones no puede usar rollback para cambiar estados de Operaciones o Contabilidad.

## 11. Voucher

- El diseño inicial tomará como referencia el voucher físico usado actualmente por Alcega/Travel Easy; se debe obtener una muestra autorizada antes de diseñarlo.
- La jerarquía tipográfica destaca código, titular, fecha/hora, servicio y punto de encuentro sin agrandar todo el documento.
- Incluye observaciones públicas, nunca observaciones internas.
- Incluye `Miembros`; muestra nombres o `—`.
- No muestra precio, importe, tarifa, condición de cobro ni estado financiero.
- No expone proveedores internos.
- Admite notas/documentos permanentes configurados por tipo de servicio, operador o plantilla.
- Si las notas no caben, continúan en otra página sin cortar contenido crítico.
- La generación debe ser reproducible: el voucher conserva la versión de datos con la que fue emitido o registra una nueva emisión tras cambios.

## 12. Matriz resumida de permisos

| Acción | Reservaciones | Operaciones | Contabilidad |
| --- | --- | --- | --- |
| Crear/editar datos comerciales | Sí | Consulta, salvo permisos especiales | Consulta |
| Agregar/modificar/eliminar ruta al editar traslado | Sí | Consulta/planificación | No |
| Suspender/reactivar reserva completa | Sí, motivo de suspensión opcional y sujeto a bloqueos de ejecución | Recibe/gestiona el efecto operativo | Consulta |
| Cancelar reserva completa | Sí, con justificación obligatoria | Recibe/gestiona el efecto operativo | Consulta |
| Cambiar estado operativo del servicio | No | Sí, según flujo | No |
| Agregar pago | Sí, con permiso | No | Sí |
| Definir crédito/gratuidad | Sí, según permiso | No | Sí/corrección |
| Reembolsar | No | No | Sí |
| Ver historial | Sí | Sí | Sí |
| Restaurar datos de reserva | Con permiso y límites | Solo sus campos/estados | Solo sus campos/estados |

La matriz final dependerá de los cargos reales que se definan en RBAC.

## 13. Escenarios mínimos de aceptación

1. Se bloquea cualquier reserva sin titular.
2. Se bloquea una excursión sin correo ni teléfono.
3. Una agencia configurada con referencia obligatoria no permite guardar sin ella.
4. Una reserva admite `A → B` y `C → D` sin inventar el tramo `B → C`.
5. Una ruta con pasajeros sobrescritos recalcula solo su propia tarifa.
6. Seleccionar privado muestra únicamente tarifarios privados compatibles.
7. Aeropuerto → hotel se clasifica como llegada; hotel → aeropuerto, como salida.
8. Una excursión no disponible el día seleccionado no se puede guardar.
9. Una excursión que prohíbe niños muestra el error junto a `Niños`.
10. Hora y lugar de recogida no se editan hasta activar su override.
11. Las observaciones internas nunca aparecen en el voucher.
12. Cancelar exige justificación y conserva historial.
13. Un usuario de Reservaciones no puede marcar no-show ni reembolsar.
14. Restaurar una versión crea una revisión nueva y no elimina pagos/eventos posteriores.
15. El voucher muestra nombres de miembros o `—` y no muestra al proveedor.
16. Suspender desde el calendario no exige motivo y marca la reserva completa como pendiente de reprogramación.
17. Una reserva suspendida no entra en operación activa ni genera candidatos facturables, pero conserva pagos, créditos, documentos e historial.
18. Reactivar exige editar los nuevos datos y revalidar disponibilidad, restricciones, tarifa y compatibilidad operativa.
19. Una reserva cancelada no puede reactivarse y sigue exigiendo justificación para cancelar.
20. Agregar, modificar o eliminar rutas solo ocurre dentro de `Editar reserva`; ninguna ruta puede suspenderse individualmente.

## 14. Preguntas P1 todavía abiertas

1. ¿Una reserva de traslado multifecha aparece una vez por cada ruta en el calendario o solo bajo una fecha principal?
2. ¿Qué combinaciones adicionales de origen/destino deben admitirse y cómo se clasifican?
3. **Resuelta.** Cada miembro registrado se guarda por separado con su nombre (§2).
4. ¿Qué representa exactamente el `número de ticket` usado en la búsqueda?
5. ¿Qué regla decide la prioridad entre punto de recogida del hotel, del proveedor y de la excursión?
6. ¿Quiénes pueden restaurar versiones y cuándo se exige justificación además de confirmación?
