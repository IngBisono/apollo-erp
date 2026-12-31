# Spike financiero de AureusERP (`070cacc4`) — APOLLO-070

Fecha: 2026-12-24. Referencias: `#44` (`#18`, `#45`–`#50`), [ADR-0012](../decisions/0012-finance-mvp-and-fiscal-boundary.md), [ADR-0029](../decisions/0029-sustituir-codigo-a-medida-por-servicios-de-terceros.md), [ADR-0030](../decisions/0030-mvp-en-dos-tramos-y-gobernanza-ligera.md), [matriz base](aureus-adoption.md) y [modelo financiero](../product/finance-operating-model.md).

## Respuesta a la pregunta principal

**Sí: AureusERP (`070cacc4`) puede servir como único libro relacional bajo PostgreSQL 16 detrás de un adaptador `Apollo\Finance` sin modificar `apps/core`, pero únicamente si el adaptador impone todas las invariantes contables y de seguridad que el núcleo no garantiza.** Las pruebas ejecutadas confirman que `Webkul\Account` resuelve facturas, notas de crédito, cobros parciales/totales, anticipos, CxP, diferencia de cambio automática, enlace 1:1 con `partners_partners`, secuencias bloqueadas con `lockForUpdate` y consultas de saldos sobre 5.000 facturas en **7,81 ms** dentro de la misma transacción PostgreSQL de Apollo. Sin embargo, el núcleo permite contabilizar asientos desbalanceados, editar/reabrir/borrar asientos contabilizados, recalcula y trunca tasas USD/DOP (`numeric(15,4)`) al guardar documentos publicados, y carece de idempotencia (`operation_id`), `branch_id`, cierres de periodo, conciliación bancaria automática y permisos por capacidad `Apollo\Identity`.

---

## Verificación ejecutada de los 12 puntos

> Entorno ejecutado: contenedor efímero `postgres:16` en `127.0.0.1`, reutilizando `apps/apollo/bootstrap.php` y `TestBootstrapHelper::ensurePluginInstalled('accounts')`, con datos sintéticos y sin tocar `apps/core` ni `scripts/`. **La evidencia no se puede reproducir desde este repositorio:** los guiones fueron temporales y no se archivaron. Las mediciones proceden de una sola ejecución y nadie las ha repetido de forma independiente.
>
> Contrastado además por lectura del código en `070cacc4` (`apps/core/plugins/webkul/accounts`): `src/Services/MoveWorkflow.php:238` (`assertPostable` no comprueba que el asiento cuadre), `src/Models/Move.php:468-483` y `:576` (la tasa se recalcula en cada `saving`, sin mirar el estado) y `database/migrations/2025_02_11_055303_create_accounts_account_moves_table.php:61` (`decimal(15, 4)`). El incremento 1 debe convertir los puntos 1, 4, 5, 6, 8 y 10 en pruebas permanentes del repositorio antes de apoyarse en ellos.

| # | Criterio | Resultado | Evidencia ejecutada (comando / observación exacta) |
| --- | --- | --- | --- |
| 1 | Asiento balanceado e inmutable tras contabilizar; editar/borrar | **No cumple** (exige adaptador + triggers PG propios) | **Ejecutado (`P1`):** `Account::confirmMove()` contabilizó asiento desbalanceado (`debit=100`, `credit=60`). Tras `POSTED`, `$balanced->update()`, edición de línea a `debit=999`, `resetToDraftMove()` y `$deleteTarget->delete()` tuvieron éxito; `inalterable_hash=null`. |
| 2 | Factura cliente, NC, pago parcial/total, anticipo, reverso y conciliación | **Cumple con adaptador** | **Ejecutado (`P2`):** `OUT_INVOICE` `1000` -> `not_paid` -> pago `400` (`partial`, `600`) -> `600` (`paid`, `0`); anticipo aislado (`amount_residual=-250`) conciliado luego a segunda factura (`paid`); NC `200` (`partial`, `300`), `unReconcile` (`500`) y `reverseAndCancel` (`reversed`). Existen tablas `accounts_bank_statements`/`_lines`, pero sin servicio automático de conciliación bancaria (`false`). PDF base vía `PDFHandler`/DomPDF (**leído**). |
| 3 | Factura de proveedor y pago | **Cumple** | **Ejecutado (`P3`):** `IN_INVOICE` `500` -> pago parcial `200` (`partial`, `300`) -> pago `300` (`paid`, `0`). |
| 4 | DOP/USD: tasa por fecha, diferencia de cambio y congelamiento | **Cumple con adaptador** (fallo crítico de tasa en núcleo) | **Ejecutado (`P4`):** con tasas `2026-12-01` (`1/60`) y `2026-12-15` (`1/62`), `reconcile` creó 1 asiento automático de diferencia de cambio (`223,16 DOP`) tras configurar `DefaultAccountSettings`. Pero `invoice_currency_rate` es `numeric(15,4)` (`0.0167`, contabilizó `5.988,02` vs `6.000,00`) y `Move::update()` en `POSTED` recalculó la tasa a `0.0154` (`rate_was_frozen_on_save=false`). El adaptador debe congelar tasa exacta y vedar `update()` directo sobre `Move`. |
| 5 | Numeración: huecos y concurrencia | **Cumple con adaptador** | **Ejecutado (`P5`):** 2 procesos PHP simultáneos con `SequenceService::nextFor()` generaron `20/20` números únicos consecutivos (`SEQ/2026/00003`..`00022`). No obstante, `Move::boot()` (`created`) consume número en borrador: cancelar `SEQ/2026/00001` deja hueco antes de `00002`; el adaptador debe numerar solo al emitir/contabilizar. |
| 6 | Reintento y concurrencia (`operation_id`) | **No cumple** en núcleo; **Cumple con adaptador** | **Ejecutado (`P6`):** `accounts_account_moves` no tiene `operation_id`/`idempotency_key`; 2 procesos simultáneos sin guarda crearon `2` facturas. Con tabla Apollo `PK (operator_id, operation_id)` e `INSERT ... ON CONFLICT DO NOTHING` (`DB::affectingStatement`) dentro de `DB::transaction`, 2 procesos simultáneos crearon **1 sola factura** (`move_id=22`, segundo devolvió `replayed`). |
| 7 | Transacción conjunta Apollo + Aureus | **Cumple con adaptador** | **Ejecutado (`P7`):** excepción tras insertar fila Apollo, contabilizar `Move` y avanzar secuencia (`next_number=23`) dentro de `DB::transaction` revirtió fila Apollo, `Move` y secuencia (`23 -> 23`), superando el chatter best-effort de Aureus (`aureus-adoption.md`). |
| 8 | Aislamiento compañía/sucursal y permisos Apollo | **No cumple** en núcleo | **Ejecutado (`P8`):** `CompanyScope` aisló factura de Compañía B (`false`), pero un `Partner` con `company_id=null` es visible entre compañías (`true`), **no existe `branch_id`** en movimientos/diarios/pagos y `InvoicePolicy` valida permisos Spatie (usuario sin rol Spatie rechazado), ignorando `Capability::Finance*`. |
| 9 | Enlace con `Apollo\Parties` sin duplicar | **Cumple con adaptador** | **Ejecutado (`P9`):** `apollo_parties_profiles.partner_id` apunta 1:1 a `partners_partners.id`; facturar sobre ese `partner_id` no duplicó contraparte (`partners_count_added=1` solo al crear la entidad canónica previa). |
| 10 | Cierre de periodo y reapertura | **No cumple** (ausente en núcleo) | **Ejecutado (`P10`):** sin columnas `lock*`/`period*` en `companies` ni tablas de periodo; contabilizar asiento en `2020-01-15` pasó sin bloqueo (`true`). Debe implementarse completo en `Apollo\Finance`. |
| 11 | Trazabilidad reserva, servicio, ruta y proveedor | **Cumple con adaptador** | **Ejecutado (`P11`):** `accounts_account_move_lines.analytic_distribution` (`jsonb`) almacenó `{reservation_id, service_id, route_id, supplier_id}` y respondió por índice/operador `@>` (`id=48`). Conviene tabla puente Apollo adicional para FK lógicas e idempotencia por línea de ruta/servicio. |
| 12 | Exportación y consulta de saldos (~5.000 docs) | **Cumple** | **Ejecutado (`P12`):** con `5.000` facturas sintéticas y `10.000` líneas (`2.934,65 ms`), la consulta de saldos abiertos tardó **`7,81 ms`** y la exportación paginada de `5.021` documentos (`8.749.929 bytes` JSON) tardó **`83,24 ms`**. |

---

## Frontera propuesta de `Apollo\Finance`

- **Guarda Apollo (`apollo_finance_*`, reutilizando `apollo_parties_profiles`):** registro idempotente de comandos (`operation_id`, huella, actor, membresía), bitácora append-only, ámbito `operator_id` + `branch_id`, periodos abiertos/cerrados y reaperturas autorizadas, tasa de cambio exacta congelada (`numeric(18,8)`), candidatos facturables y de CxP ligados a `reservation_id`/`service_id`/`route_id`/`supplier_id`, líneas de extracto/conciliación bancaria asistida, soportes de gastos, plantillas de PDF interno (factura/recibo no fiscal) y disparadores PostgreSQL propios en migración Apollo si se exige bloquear mutaciones/borrados directos sobre `accounts_account_moves`/`_lines` en estado `posted`.
- **Guarda Aureus (`accounts_*`, `sequences`, `partners_partners`, `companies`):** plan de cuentas, diarios, asientos, líneas de mayor, `partial_reconciles`/`full_reconciles`, `accounts_account_payments` y contraparte única (`partners_partners`).
- **No se duplica:** no existe segundo libro mayor/saldos fuera de `accounts_account_moves`/`_lines`, no se duplican agencias/proveedores fuera de `partners_partners` + `apollo_parties_profiles`, y no se copian datos de reservas/operaciones (solo identificadores UUID).

---

## Orden estimado de incrementos para el Tramo 2

*(Estimación del tamaño habitual de los incrementos del Tramo 1; requiere aprobación explícita antes de construir.)*

1. **Incremento 1 (`APOLLO-071` mínimo):** módulo adaptador `Apollo\Finance`, idempotencia, guardas de balance/inmutabilidad/periodos, catálogo mínimo de cuentas DOP/USD, enlace con `Parties` y capacidades `Finance*`.
2. **Incremento 2 (`#18` + `APOLLO-072` base):** bandeja de elegibilidad desde `Reservations`/`Operations`, emisión de factura interna B2B/B2C con tasa congelada, trazabilidad por ruta y PDF interno no fiscal.
3. **Incremento 3 (`APOLLO-074` base):** registro manual de pagos (transferencia, efectivo, terminal), parciales/totales, anticipos sin aplicar, recibo PDF no fiscal, notas de crédito y antigüedad de CxC.
4. **Incremento 4 (`APOLLO-076` base):** candidatos de CxP desde costos operativos confirmados, validación contra tarifario/servicio y liquidación básica de proveedores.
5. **Incremento 5 (`APOLLO-075` + `APOLLO-077`):** cajas/bancos por sucursal/moneda, carga de extractos y conciliación bancaria asistida, gastos/caja chica con soportes.
6. **Incremento 6 (cierre Tramo 2):** exportaciones contables completas, reportes básicos por dimensión y protocolo de paralelo/reconciliación contra Travel Easy.

---

## Preguntas `F1`–`F18`: bloqueo del primer incremento y valores por defecto

| Grupo | Preguntas (`decision-questions.md`) | Quién | Valor por defecto seguro propuesto (solo para las bloqueantes) |
| --- | --- | --- | --- |
| **Bloquean incremento 1–2** | `F2` (corte B2B), `F3` (hito facturación), `F4` (fijación/congelamiento tasa DOP/USD), `F6` (bancos/cajas/sucursales MVP), `F7` (doble aprobación), `F17` (paralelo con Travel Easy) | `F4`, `F7`, `F17`: **[Contador]**; `F2`, `F3`, `F6`: Dirección/Finanzas | **`F2`:** factura por reserva o selección manual en rango de fechas (`finance-operating-model.md §19`). **`F3`:** candidato al confirmar/completar servicio con emisión manual. **`F4`:** tasa diaria aprobada por Finanzas, congelada en Apollo (`numeric(18,8)`) al emitir sin recalcular asientos. **`F6`:** 1 caja DOP/USD por sucursal + bancos locales para registro manual sin pasarela. **`F7`:** segunda aprobación (`FinanceRefund`/`ManagerApprove`) para notas de crédito, reversos, castigos y reapertura de periodo. **`F17`:** Travel Easy sigue oficial; Apollo marca PDFs como internos/no fiscales y concilia cierres diarios. |
| **Pueden esperar al incremento que las usa** | `F5` (límites crédito), `F8` **[Contador]** (soportes CxP), `F10` **[Contador]** (reparto costo compartido), `F11` (políticas cancelación/no-show), `F12` **[Contador]** (gastos/anticipos), `F15` **[Contador]** (reportes), `F16` **[Contador]** (saldos de apertura al migrar) | Dirección / **[Contador]** | No bloquean los incrementos 1–2 (`F5` arranca como alerta sin bloqueo duro; `F16` se exige antes del corte oficial de Travel Easy). |
| **Diferidas fuera del Tramo 2** | `F1` **[Contador]** (tipos de comprobante fiscal), `F9` **[Contador]** (nómina), `F13` **[Contador]** (presupuesto), `F14` (pronóstico 13 semanas), `F18` **[Contador]** (certificación/proveedor e-CF) | **[Contador]** / Gerencia | Excluidas de Tramo 2 por ADR-0012 y ADR-0030; `F1` y `F18` se reabren al activar `APOLLO-073`. |

---

## Qué no se comprobó

- **UI Filament de Aureus y Playwright:** no se probó ningún formulario Livewire/Filament de `accounts`/`accounting`; la UI de Apollo será React sobre contratos propios.
- **Generación binaria real de PDF interno y reglas DGII:** solo se verificó por lectura que `PDFHandler`/DomPDF existe en `support`; no se renderizó plantilla propia ni cálculo fiscal dominicano (ITBIS/retenciones/e-CF).
- **Carga concurrente sostenida:** los 5.000 documentos se midieron en consulta agregada y chunk JSON secuencial, sin contención simultánea masiva. La integración posterior de Finanzas prueba `pg_dump` y `pg_restore` con sus datos sintéticos en otra base del mismo contenedor (`tests/finance/ledger-restore.php`).
- **Nómina, presupuestos y conciliación bancaria automática:** fuera de alcance (Tramo 2) o inexistentes como servicio en el núcleo.
