# Contrato API interno de plataforma

Contrato API v1 de APOLLO-022 (#11), iniciado en PR #83 y ampliado con las rutas de
soporte y recuperación de APOLLO-020. `docs/contracts/platform-v1.openapi.json`
describe **84 operaciones** de sesión (10), identidad y soporte (17), catálogo
(10), terceros (15), tarifas de traslado (6), reservaciones de llegada (7),
operaciones de llegada (7) y excursiones (12). El catálogo interno ofrece zonas y lugares con lecturas por capacidad y
escrituras con `configuration.manage`. Los listados admiten filtros explícitos y
25 registros por página. Un duplicado devuelve `409 catalog_duplicate` con el
ID del registro del mismo operador. Las agencias, sus contactos y proveedores
referencian el partner canónico de AureusERP. Las escrituras devuelven el perfil
turístico y las lecturas añaden los datos canónicos y la disponibilidad. Editar
datos canónicos requiere su versión además de la revisión del perfil. El
historial muestra el nombre visible del actor y los campos canónicos afectados,
sin copiar sus valores.
Los datos maestros de catálogo y terceros son comunes a todo el operador y
`configuration.manage` permite editarlos incluso con una membresía de sucursal.
Las tarifas mínimas vinculan un aeropuerto o puerto con una zona. Su importe es
una cadena decimal de dos posiciones. Las opciones filtran por modalidad,
vigencia y capacidad, y priorizan las tarifas aplicables de la agencia. Una
lista vacía indica tarifa pendiente. Operaciones carece de acceso a precios.
Los criterios de #11 se aceptaron en CP2 con CI verde sobre el árbol de `main`
(run 46970928517); pendiente solo la revisión manual de `/api-docs/index.html` con
lector de pantalla. CP3 únicamente revalida el candidato combinado; este avance no cierra M1.

## Generación y cliente

`tools/api-contracts` tiene un lock y compilador independientes del frontend.
Desde la raíz del repositorio:

```text
npm --prefix tools/api-contracts ci --ignore-scripts
npm --prefix apps/backoffice ci --ignore-scripts
npm --prefix tools/api-contracts run generate
npm --prefix tools/api-contracts run verify
node --test tests/contracts/platform-inventory.test.mjs
node scripts/verify-session-auth.mjs integration contracts
```

La generación solo permite referencias locales; rechaza referencias externas o
inexistentes antes de invocar el generador. `check` compara el resultado exacto,
sin editarlo. CI queda configurada para repetir esa comprobación, sus controles
negativos y la comparación con las rutas reales de Laravel. Los tipos
generados no se formatean manualmente, pero sí se compilan con TypeScript real
del frontend. Los controles de tipos rechazan rutas y roles inexistentes,
escrituras sobre el journal y solicitudes sin CSRF o membresía requerida.

`createPlatformClient` acepta únicamente el origen confiable de despliegue,
HTTPS (HTTP solo en loopback), sin credenciales, ruta, query ni fragmento.
Envía cookies de mismo origen; no sigue redirecciones ni reintenta solicitudes.
CSRF y contexto de membresía se proporcionan expresamente conforme al contrato.
No guarda credenciales o tokens en almacenamiento del navegador ni registra
cuerpos HTTP. El cliente no valida esquemas en runtime: los tipos por sí solos
no prueban que la respuesta del backend cumpla el contrato.

## Conformidad HTTP y documentación local

El modo `integration contracts` usa la suite HTTP completa y una base
PostgreSQL desechable, sin datos reales. Ajv 2020 valida respuestas JSON y las
solicitudes aceptadas sin coerción ni eliminación de campos. Cada solicitud se
captura antes de que `fetch` consuma su cuerpo. Se comprueban datos JSON,
encabezados requeridos, parámetros de ruta, paginación decimal y filtros
declarados, además de presencia de la cookie cuando se requiere autenticación.
Si la operación no declara cuerpo, solo se acepta una petición sin contenido;
por ejemplo, cerrar sesión no envía un objeto JSON vacío.
La presencia de cookie no demuestra identidad: esa comprobación sigue siendo
responsabilidad del backend real. Los datos inválidos de pruebas negativas sí
llegan al servidor; el harness no sustituye su validación.
Exige entrada aceptada, respuesta positiva y una negativa
por operación y cobertura de los rechazos de autenticación, permisos, CSRF,
conflictos, validación, límites y fallos controlados. No cuenta HEAD ni los
rechazos previos al middleware como respuestas JSON exitosas. Los diagnósticos
solo incluyen operación, estado y clase de incumplimiento, nunca cuerpos o
credenciales. La ejecución local completa del 2026-10-07 aprobó los controles
de respuestas positivas y negativas de las 17 operaciones entonces vigentes, junto con
generación/compilación, rutas reales y licencias (histórico: el contrato actual
tiene 58 operaciones y `assertCoverage` exige respuesta positiva y negativa para
cada una).
El número de observaciones se mide
durante cada ejecución, no se fija como su propio criterio de aceptación.

`generate` produce también `apps/backoffice/public/api-docs/index.html`, servida
en `/api-docs/index.html` por el laboratorio local. Incluye navegación entre
endpoints y componentes, parámetros, cuerpos, respuestas y autenticación.
Utiliza el CSS semántico existente, controles HTML nativos y una CSP sin scripts.
No ejecuta solicitudes API, no solicita credenciales ni carga recursos externos.
`check` rechaza tanto tipos como documentación desactualizados. Las pruebas del
navegador comprueban teclado, consola/red, ausencia de desbordamiento y axe AA
en 320, 768, 1024 y 1440 px; esto no sustituye una auditoría manual completa de
lector de pantalla para toda la aplicación.

## Compatibilidad en CI

`compatible` compara contra el SHA exacto de la base de la PR, o el commit
anterior de un push. CI obtiene su historia con `fetch-depth: 0`; no compara
contra un snapshot que la misma PR pueda sustituir. Para ejecutar localmente:

```text
node tools/api-contracts/check-compatibility.mjs <SHA-completo-de-la-base>
```

La política es conservadora: permite operaciones nuevas y componentes nuevos
que no alteren contratos existentes. Rechaza cambios en operaciones previas,
dependencias de esquemas, autenticación, encabezados, respuestas, paginación o
políticas de reintento, incluso cuando una edición pueda parecer compatible.
Esas modificaciones requieren revisión/versionado explícito; cambiar únicamente
`info.version` no permite omitir el rechazo. No se intenta demostrar inclusión
matemática entre esquemas JSON arbitrarios.

Por decisión del propietario (2026-12-18), mientras cierra el Tramo 1 el
comparador aplica una exención temporal «en desarrollo» sobre la lista explícita
de `tools/api-contracts/development-prefixes.json` (`/api/apollo/v1/catalog/`,
`/api/apollo/v1/parties/`, `/api/apollo/v1/rates/`,
`/api/apollo/v1/reservations/`, `/api/apollo/v1/operations/`,
`/api/apollo/v1/excursions/` y, desde 2027-01-01, `/api/apollo/v1/finance/`). La lista se lee **únicamente desde la base** de
la comparación (nunca desde el diff de la PR candidata) y la salida de `compatible`
informa qué operaciones salieron por esa exención. Sus operaciones pueden cambiar
o eliminarse junto con las pantallas, pero cualquier esquema compartido con una
operación congelada (sesión, identidad y resto) sigue comprobado y falla en CI
si cambia. Las seis primeras salen de la lista al cerrar el Tramo 1 y la de finanzas al
cerrar el Tramo 2, en una PR propia.

En la primera adición del borrador 0.1.0, si la base protegida todavía no contiene
el archivo, CI lo informa como alta inicial y **no afirma compatibilidad con
clientes anteriores**. Las pruebas negativas del comparador y la conformidad
siguen siendo obligatorias.

## Reservaciones de traslado y excursión

`type` distingue `transfer` de `excursion` y queda fijo al crear. Los traslados llevan `routes`. Las excursiones llevan `excursion`, exigen correo o teléfono y llevan su propio `rate`. Los reintentos de traslados registrados antes de este cambio conservan su huella y se siguen leyendo como `transfer`.

En una excursión, `pickup.time` y `pickup.location` en `null` usan la configuración congelada. Un valor explícito sustituye el campo correspondiente. Omitir `supplier_id` al editar conserva la asignación. El voucher incluye la recogida y las instrucciones públicas, y la asignación permanece en el registro interno.

El `rate` de una excursión sigue las reglas del de una ruta: `authorized` envía la tarifa elegida y su revisión, `keep` conserva la congelada y `pending` confirma que no hay tarifa. Si existe una compatible, `pending` devuelve `409 rate_available`. En las tarifas por unidad, `units` es opcional. Si falta se usa el mínimo que cubre a los pasajeros y nunca se acepta menos. La respuesta añade el desglose congelado en `lines`. Un total `0.00` es válido y distinto de `null`.

### Voucher y PDF

`GET /reservations/{id}/voucher` devuelve los mismos datos que imprime el PDF, por lista permitida. Nunca incluye proveedor, precio, condición de cobro, notas internas ni identificadores. `POST /reservations/{id}/voucher/issues` registra la emisión de la revisión indicada y `GET /reservations/{id}/voucher/issues/{issue}/pdf` descarga siempre el documento registrado, aunque la reserva cambie después. El mismo contenido devuelve la emisión anterior; cualquier cambio crea otra. En cada ruta, `lead_name` y `passengers` solo tienen valor cuando su encargado o sus cantidades difieren de la cabecera. Cada solicitud queda registrada con su autor, también cuando devuelve una emisión anterior, y repetir un `operation_id` devuelve siempre la misma emisión. Una reserva suspendida o cancelada responde `409 voucher_unavailable` en ambas operaciones.

`/reservations/voucher-settings` guarda los datos de la empresa, el logo y las indicaciones que imprimen los vouchers siguientes. Exige `reservations.voucher_settings`, que solo tiene un administrador de todo el operador. `GET` devuelve la versión vigente, con `revision: 0` si no se ha guardado ninguna. `POST` envía todos los campos y crea una revisión; `logo` indica `keep`, `remove` o `replace` con el archivo en Base64. Solo se aceptan PNG y JPEG, por su contenido, y solo se conserva la imagen recortada y reducida. En las indicaciones, `{phone}` es el único marcador. `/history` devuelve las revisiones; no se pueden restaurar. Una petición con logo ocupa hasta 6,8 MB: el servidor que publique la API debe admitir cuerpos de ese tamaño en esta ruta (`post_max_size` y el límite equivalente del proxy) y `memory_limit` de 128 MB o más; procesar una imagen de 4 millones de píxeles usa unos 74 MB sin contar la aplicación. Los datos de la empresa y el logo son también los de las facturas, a través del contrato `CompanyDetails` de Reservaciones.

Mientras no haya ajustes guardados, los datos salen de la configuración del servidor: `APOLLO_VOUCHER_TRADE_NAME`, `APOLLO_VOUCHER_LEGAL_NAME`, `APOLLO_VOUCHER_TAX_ID`, `APOLLO_VOUCHER_ADDRESS`, `APOLLO_VOUCHER_PHONE`, `APOLLO_VOUCHER_EMAIL`, `APOLLO_VOUCHER_WEBSITE` y `APOLLO_VOUCHER_LOGO_PATH` (ruta absoluta de un PNG o JPEG fuera del repositorio). Los valores por defecto son sintéticos y, sin archivo legible, no hay logo.

### PDF de la factura y de la nota de crédito

`POST /finance/invoices/{id}/pdf` descarga el PDF de una factura emitida con el mismo permiso y la misma sucursal que verla (`finance.view`); una factura ajena o inexistente responde `404`. Imprime solo lo que la factura guardó al emitirse, por lista permitida: nunca proveedor, costo, notas ni identificadores. La primera descarga fija los datos de la empresa y el logo, y las siguientes devuelven los mismos bytes aunque cambien los ajustes, mientras no se apruebe otra nota de crédito sobre la factura. Es un `POST` porque cada descarga queda registrada con su autor y su fecha; repetir un `operation_id` no la registra dos veces. Dibujar una factura de 500 líneas usa unos 160 MB, así que esta ruta necesita un `memory_limit` mayor que los 128 MB por defecto de PHP.

Cada nota de crédito aprobada da a su factura una versión nueva del PDF, que devuelve la descarga siguiente: con las notas y el importe acreditado o, si ya no queda nada por cobrar, con «ANULADA» en todas las páginas y el número y la fecha de la nota que la anuló. El total original no cambia y las versiones anteriores se conservan; repetir el `operation_id` de una descarga devuelve la versión que se descargó entonces.

`POST /finance/credit-notes/{id}/pdf` descarga el PDF de una nota aprobada con el permiso y la sucursal de verla. Una solicitud pendiente o rechazada responde `409`. La primera descarga lo fija y cada una queda registrada. Nunca imprime el motivo, que se escribe para quien decide, ni quién la pidió o la aprobó.

`POST /finance/receipts/{id}/pdf` descarga el PDF de un cobro con el permiso y la sucursal de verlo (`finance.view`); un cobro ajeno o inexistente responde `404`. La primera descarga fija los datos de la empresa y el logo; si el cobro se reversa después, la siguiente descarga genera la versión marcada como «REVERSADO» con su fecha, sin imprimir el motivo interno ni enumerar facturas aplicadas. Cada solicitud queda registrada con su autor y su instante, y repetir un `operation_id` devuelve la versión que descargó entonces sin registrarla dos veces.

`GET /finance/trial-balance` calcula en SQL con `numeric` el balance de comprobación en pesos (`DOP`) para el rango obligatorio `from`..`to` (`from <= to`), contando solo los asientos sellados de Apollo con el mismo alcance de sucursal que la lista. Los saldos llevan signo (positivo deudor, negativo acreedor) y el saldo inicial acumula todo lo anterior a `from` (incluidos ingresos y costos, al no existir cierre anual). El servidor verifica que débitos y créditos cuadren y expone `balanced: false` si hay descuadre.

`POST /finance/entries/export` lee por bloques y entrega completo con `Content-Length` un CSV UTF-8 con BOM (RFC 4180, cabeceras en español, punto decimal sin separador de miles) de las líneas de asientos en un rango obligatorio de hasta 366 días (`journal` opcional), con permiso `finance.view`, alcance de sucursal, clave de idempotencia y auditoría de actor, filtros y cantidad de líneas escritas sin registrar descripciones ni conservar el archivo en disco. Un reintento idéntico se audita una sola vez y reconstruye el archivo con el libro actual, así que puede incluir asientos posteriores. Neutraliza con un apóstrofo los textos iniciados en `=`, `+`, `-`, `@` (también tras espacios), tabulador o retorno, manteniendo numéricos los importes negativos, y rechaza con `409 export_too_large` o el error correspondiente antes de responder si supera el límite de líneas o falla la lectura, sin entregar un archivo truncado ni registrar auditoría.

`GET /finance/income-statement` calcula en SQL con `numeric` el estado de resultados en pesos (`DOP`) para el rango obligatorio `from`..`to` (`from <= to`), agrupando las cuentas por `accounts_accounts.account_type` sobre los asientos sellados de Apollo con el mismo alcance de sucursal: `income` (positivo acreedor), `direct_cost` (positivo deudor, resta en `gross_profit`), `other_expenses` (`expense` y `expense_depreciation`, positivo deudor, resta en `net_income`) y `other_income` (`income_other` para diferencias de cambio y caja, positivo acreedor, suma en `net_income`), mostrando cualquier saldo contrario en negativo y exponiendo en `unclassified` las cuentas fuera de balance o sin sección.

`GET /finance/balance-sheet` calcula en SQL con `numeric` el balance general en pesos (`DOP`) a la fecha obligatoria `as_of`, clasificando por `accounts_accounts.account_type` (`assets` positivo deudor; `liabilities` y `equity` positivos acreedores) y sumando ingresos y gastos hasta `as_of` en `equity.accumulated_result` (`calculated: true`) al no haber cierre anual; verifica en la misma consulta que activo sea igual a pasivo más patrimonio (`balanced`), y expone en `unclassified` cualquier cuenta cuyo tipo no encaje en las secciones.

`GET /finance/cash-flow` calcula en SQL con `numeric` el flujo de efectivo contable en `[from, to]` (`from <= to`, con `branch_id` opcional y el mismo permiso `finance.view` y alcance por sucursal que el estado de resultados) sobre los asientos sellados de Apollo: informa saldo inicial, entradas, salidas, traslados internos y saldo final por caja y banco en su moneda y en total en pesos (`DOP`) al valor en libros de los asientos (sin re-convertir a la tasa de hoy); agrupa entradas y salidas por motivo de la cuenta contraria (`customer_receipts`, `supplier_payments`, `expenses` de tipo `expense`, `cash_differences` y `other` para todo lo demás), mantiene los traslados internos entre cajas y bancos propios aparte sumando cero en el total, descuenta las reversiones en el motivo del movimiento original en la fecha de la reversión, y expone `balanced` comprobando que saldo inicial más entradas menos salidas iguale al saldo final y coincida con las cuentas de efectivo en el balance general a `to`.

### Plazos de pago y vencimiento de facturas

`/finance/payment-terms` guarda el plazo general del operador (`default_days`, de 0 a 180 días enteros o `null` mientras no exista) y los plazos propios por agencia (`agencies`), con revisión esperada, historial en `/finance/payment-terms/history` y auditoría de actor e instante. Lo lee cualquiera con `finance.view`, también con límite de sucursal porque es un ajuste de todo el operador, y solo lo cambia `finance.receivable` sin límite de sucursal; cada agencia se valida con `AgencyDirectory` sin escribir el plazo en las tablas de Parties y una agencia desactivada solo puede conservarse sin cambios o retirarse.

Al emitir una factura, la vista previa y la emisión calculan `due_date` sumando a `invoice_date` el plazo vigente (0 días para ventas directas a un titular o si aún no hay plazo general ni propio de la agencia, en cuyo caso la vista previa marca `payment_term_missing` sin bloquear). Si el plazo vigente cambia entre la vista previa y la emisión, la huella deja de valer; cambiar el ajuste después no mueve las facturas ya emitidas. `GET /finance/invoice-balances` expone `due_date`, `days_overdue` y el filtro `overdue`, `GET /finance/receivables-aging` agrupa desde `due_date` (`not_due`, `days_1_30`, `days_31_60`, `days_61_90`, `days_over_90`) y `GET /finance/customer-statement` añade el saldo vencido (`summary.overdue`) a la fecha de negocio en `America/Santo_Domingo` (`as_of`), calculada en el servidor. Cuentas por pagar no cambia.

## Tarifas de excursión y precio por edad

`/rates/excursions` sigue el modelo de `/rates/transfers`, pero sus escrituras exigen todos los campos y usan `null` para los opcionales. `/options` incluye en `quote` el desglose para los pasajeros pedidos. En las tarifas por unidad usa el mínimo de unidades, o las pedidas en `units` si son más; la cantidad cobrada se lee en la línea.

En las tarifas de traslado, `child_amount` e `infant_amount` se envían juntos. Omitir ambos al editar conserva los importes guardados y `null` los borra. `null` significa «sin declarar» y `0.00`, gratis.

## Tarifas acordadas con proveedores

En el backoffice, **Catálogo → Tarifas de proveedor** reúne traslados y excursiones en una pestaña separada de las tarifas de venta. Un importe por edad vacío queda sin acordar. Solo un cero explícito indica que el proveedor no cobra por esa edad. Una nueva vigencia cierra la anterior y crea la siguiente con dos operaciones independientes. Si se interrumpe el segundo paso, se puede reintentar sin volver a cerrar la primera.

`/rates/supplier-transfers` y `/rates/supplier-excursions` guardan lo que cobra cada proveedor, en tablas propias y con los mismos términos que las tarifas de venta, con `supplier_id` en lugar de `agency_id`. Las leen `operations.costs` y `finance.payable`; solo `operations.costs` las crea y las revisa. Admiten `USD` y `DOP`, las monedas de Finanzas. Todos los campos son obligatorios y usan `null` para los opcionales.

Dos tarifas activas del mismo proveedor y servicio no comparten fechas, tampoco en monedas distintas: responde `409 rate_overlap` con `existing_id`. Una tarifa nueva o activa exige un proveedor disponible que preste ese servicio. Si el proveedor se desactiva después, sus tarifas se conservan y se pueden retirar.

Otros módulos preguntan el costo por el contrato interno `Apollo\Rates\Contracts\SupplierCosts`, que no tiene ruta HTTP. Responde `agreed` con la tarifa, su revisión y el desglose; `none` si no hay tarifa, o `ambiguous` con todas las que encajan si la preferencia de las tarifas de venta no decide. Nunca estima ni elige.

## Costo comprometido con el proveedor

Al asignar un proveedor, Operaciones guarda en la misma transacción lo que se le debe por ese servicio: tarifa, revisión, desglose, importe, moneda y fecha. Cada ruta de un traslado tiene su costo; una excursión tiene uno solo, incluya o no el transporte. La flota propia no genera ninguno. Si se elige o cambia efectivamente el proveedor y no hay tarifa (`none`), la asignación exige `reason` en Operaciones o `excursion.supplier_reason` en Reservaciones. Sin motivo se devuelve 409 `supplier_rate_reason_required` y se revierte la operación. Los estados `rule_pending` y `ambiguous` no lo exigen. Tampoco se exige al recalcular, reactivar o restaurar. El historial de costos conserva el motivo, el autor y la fecha. Costos y servicios por pagar muestran el último motivo del servicio para ese proveedor en `unrated_reason`, si lo hay. En `GET /operations/suppliers`, los parámetros opcionales `mission_id` y `supplier_id` juntos permiten anticipar el aviso con `unrated` sin revelar precios.

Si cambian el proveedor, la fecha, los pasajeros o la ruta se añade otro costo y el anterior queda en el historial. Revisar la tarifa después no altera lo comprometido. Volver a asignar el mismo proveedor busca tarifa otra vez solo si aún no había un importe. Quitar el proveedor o retirar el servicio añade `released`.

Si se mantiene el proveedor y cambia el servicio, se vuelve a calcular el importe con la tarifa elegida a mano siempre que siga siendo aplicable. Si deja de servir, el costo queda por resolver aunque haya una única alternativa. El historial distingue la elección original del recálculo que hizo el sistema al cambiar el servicio.

`GET /operations/services/{id}/costs` devuelve el costo vigente y su historial, y `GET /operations/service-costs` los servicios de proveedores de un período, con código, ruta o excursión y sin datos del titular ni de los viajeros. `status=unresolved` junta `rule_pending`, `ambiguous` y `none`. Ambas exigen `operations.costs`. Ninguna otra respuesta de Operaciones, Reservaciones o el voucher incluye el costo.

Si una tarifa se cobra por unidad y la venta también, con la misma unidad, el costo usa las unidades vendidas. En los demás casos, o si las vendidas no alcanzan, usa el mínimo que cubre a los pasajeros. `quantity_source` dice cuál (`sold` o `minimum`). La regla está solo en `SupplierExcursionSearch` y `ResolveSupplierCosts`. Reservaciones publica el número y el nombre de las unidades, nunca el precio de venta.

Con `operations.costs` se puede elegir la tarifa a mano. `GET /operations/services/{id}/cost-options` da las que encajan y `POST /operations/services/{id}/costs` fija una. Sirve para un costo `ambiguous`, para una tarifa acordada después y para un servicio ya completado. Nunca se escribe un importe ni cambia la asignación o el estado operativo. Exige la revisión esperada del costo y pide `reason` para sustituir un importe. Una factura de proveedor no bloquea los cambios en Operaciones.

La primera confirmación manual de una tarifa automática queda registrada. Volver a elegir la misma tarifa sin cambios devuelve el costo vigente sin añadir una revisión. La solicitud queda vinculada a esa revisión para que sus reintentos devuelvan el mismo resultado incluso después de otros cambios.

Finanzas lee los servicios por proveedor, con su estado operativo y su costo, por el contrato interno `Apollo\Operations\Contracts\SupplierServices`. Es de solo lectura y no tiene ruta HTTP.

## Facturas de proveedores

Con `finance.view`, `GET /finance/payable-services` lista los servicios completados por liquidar en un intervalo de hasta 92 días. Los no-show se consultan aparte con `execution_status=no_show`. Los servicios sin costo acordado indican el motivo y quedan fuera del registro hasta que Operaciones lo fije.

Con `finance.payable`, `POST /finance/supplier-invoices` admite hasta 1.000 servicios. Cada línea incluye la revisión del costo, el indicador de no-show y el importe cobrado. Solo un miembro de todo el operador puede combinar sucursales. Las diferencias por línea, los no-show y la ausencia expresa de documento (`without_document: true`) requieren motivo y aprobación de otra persona antes de contabilizar. La deuda se registra exenta y en USD usa la tasa aprobada del día de la factura.

Mientras esté pendiente o registrada, la factura reserva los servicios y el número del proveedor sin distinguir mayúsculas ni espacios. El rechazo o la anulación los libera. `POST /finance/supplier-invoices/{id}/void` pide la anulación con motivo. Otra persona la aprueba y genera el asiento inverso a la tasa original. El detalle y `GET /finance/supplier-invoices/exceptions` señalan cambios posteriores sin modificar la factura.

## Pagos a proveedores

Tesorería (`finance.treasury`) registra en `POST /finance/supplier-payments` un pago ya realizado por caja o transferencia, con referencia obligatoria para las transferencias. `allocations` admite hasta 50 facturas registradas del mismo proveedor y moneda. El resto queda como anticipo. Quien registró una factura puede registrar su pago o aplicarle un anticipo. Solo otra persona puede aprobar el pago. Combinar sucursales exige alcance de todo el operador.

Otra persona con `finance.refund` o `approvals.manager` y alcance de todo el operador decide por la ruta habitual de aprobaciones. Al aprobar se vuelven a comprobar saldos, periodo y caja. Si algo impide contabilizar, la solicitud sigue pendiente. El pago usa la tasa aprobada de su fecha y cada deuda conserva la suya. Hay que volver a ejecutar `apollo:finance:provision` para añadir la cuenta de activo Anticipos a proveedores, con código provisional en `config/finance.php`.

Con `finance.view`, la lista y el detalle de pagos muestran las decisiones. Para el conteo a ciegas, `GET /finance/supplier-payments/pending-cash` con `branch_id`, `currency` y `through` solo indica si hay pagos de caja pendientes hasta ese día. Cerrar el día o mes impide aprobar esos pagos hasta la reapertura correspondiente.

`POST /finance/supplier-payments/{id}/reversal` pide el reverso con motivo. Antes de decidir un reverso o una anulación de factura, `GET /finance/approvals/{id}/supplier-applications` muestra a quien consulta todo el operador las aplicaciones que se retirarán. Al aprobar se retiran juntas y se invierte el asiento original. Anular una factura deja el importe retirado como anticipo. Estas operaciones no envían dinero.

Con `finance.view`, `GET /finance/supplier-invoice-balances` lista el saldo pendiente de cada factura de proveedor registrada, junto con el importe ya pagado, lo propuesto en pagos pendientes de decisión (sin descontarlo del saldo) y quién registró la factura (`registered_by_user_id`). `GET /finance/payables-aging` agrupa por proveedor y moneda los saldos abiertos según la antigüedad desde la fecha de la factura, sin vencimientos acordados. `GET /finance/supplier-statement` muestra los movimientos de un proveedor en una moneda (facturas, anulaciones, pagos y reversos) junto con la deuda abierta y el anticipo restante por separado, sin compensarlos. Un miembro de una sucursal solo ve las facturas de su sucursal y los pagos de esa sucursal que no incluyan otras.

## Gastos y caja chica

Tesorería (`finance.treasury`) registra en `POST /finance/expenses` un gasto ya pagado en efectivo o transferencia (`DOP` o `USD`) con categoría fija (`vehicle_wash`, `souvenirs`, `fuel`, `tolls`, `parking`, `other`), destinatario corto, descripción (obligatoria en `other`) y reserva opcional consultada por el contrato publicado de Reservaciones (`GET /finance/reservations?code=...`). El comprobante exige comercio y número, o bien `no_receipt_reason` cuando no existe, nunca ambos ni ninguno; dos gastos vigentes no repiten comercio y número sin distinguir mayúsculas ni espacios (`409 expense_receipt_repeated`).

El asiento se contabiliza en el momento en la cuenta de gasto (`61xx`, tipo `expense`) de `config/finance.php` contra la caja o el banco de la sucursal, aplicando mes abierto, día de caja no cerrado, bloqueo por sucursal, saldo suficiente en caja (`409 cash_insufficient`) y tasa aprobada en `USD`, de modo que aparece por sí solo en movimientos de caja/banco, cierre de caja, conciliación bancaria y estado de resultados. Un gasto no se edita ni se borra: `POST /finance/expenses/{id}/void` pide su anulación con motivo y, cuando otra persona la aprueba, un asiento inverso devuelve el dinero y libera el número del comprobante. `finance.view` lee lista y detalle (`GET /finance/expenses`, `GET /finance/expenses/{id}`) con filtros por fechas, categoría, sucursal, estado y `without_receipt`, limitados a la sucursal del actor cuando corresponde.

## Errores y límites del contrato inicial

Un add-on de plataforma normaliza los fallos del kernel bajo `/api/apollo/v1/*`
como `{ error: { code, message } }`. Incluye validación, CSRF y rechazos de rutas
o métodos antes del middleware de sesión. Conserva el estado HTTP,
`Retry-After`, `Allow` y cookies cifradas con sus atributos; evita caché y agrega
encabezados de seguridad. Los mensajes son seguros y están en español. No
reenvía mensajes de excepción, errores de campos ni datos ingresados: por ahora
la validación da un aviso general del formulario. Los códigos públicos existentes
de MFA/conflictos permanecen; códigos desconocidos y fallos internos se reducen
a un código seguro según el estado HTTP.

La API v1 publica únicamente JSON. Su frontera fija esa negociación antes de
los middlewares de autenticación, también cuando el cliente omite `Accept`,
pide HTML o usa un comodín. Así una solicitud anónima devuelve el rechazo
contractual 401, sin intentar resolver una página de login del ERP upstream.
No cambia permisos, CSRF, cookies ni negociación de rutas externas u otras
versiones. Los controles HTTP prueban los cinco endpoints de consulta de
identidad con esas variantes, además de la conformidad completa existente.

Éxitos, rutas upstream y otras versiones permanecen intactos. HEAD nunca lleva
cuerpo. El límite de 4096 bytes del router desechable sigue devolviendo 413 vacío
antes del bootstrap; no es un error JSON del kernel. Esta normalización tampoco
certifica fallos de proceso/bootstrap que impidan cargar el add-on. El núcleo
de Aureus no se modifica. Es un ajuste del contrato inicial integrado mediante
PR #83, no una migración silenciosa de clientes en producción.

El historial de cambios de membresía proyecta `occurred_at` en UTC con precisión
de segundos (`+00:00`), sin modificar los eventos almacenados. Las pruebas usan
un instante conocido con desfase `-04:00` y sesiones PostgreSQL en UTC y
`America/Santo_Domingo`; comprueban la misma proyección en la respuesta HTTP.
El esquema rechaza fechas locales, formatos de PostgreSQL y fechas inválidas.
Esto ajusta el contrato inicial integrado, no una API estable de producción.

La suite local del 2026-10-07 verificó la normalización mediante controles
directos, las 17 operaciones HTTP reales de entonces y permisos PostgreSQL con/sin caché.
PR #83 quedó integrada en `main` mediante `8dc8200f39cb5c7b590e1865dcaab63e64db6f34`.
Su head `ede2c886ab051a5f3c9624b429535df7dbb2efeb` pasó los cuatro checks y
revisión independiente, con la observación de cuerpos no declarados resuelta.
Se verificaron entonces las 17 operaciones/447 respuestas, 19 pruebas de tooling,
11 unitarias del frontend y 13 de navegador. La documentación navegable y el
comparador de compatibilidad están integrados, sin habilitar un servidor operativo.
La reconciliación con las rutas de soporte y recuperación de APOLLO-020 está hecha:
el inventario final tiene 27 operaciones, verificadas por
`tests/contracts/platform-inventory.test.mjs` (paso de CI «Match platform contract
to actual Laravel routes»). Toda futura ruta debe ampliar el mismo contrato.
Las excepciones legales exactas y avisos están descritos en ADR-0020; no se
extienden al runtime ni a otras versiones.
