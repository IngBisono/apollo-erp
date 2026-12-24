# Plan maestro de Apollo

Última actualización: 2026-10-29
Estado: desarrollo local autorizado; M0 completado y verificado; M1 en curso; módulos turísticos aún no implementados

Actualización 2026-12-17: ADR-0029 y ADR-0030 reducen el alcance (spike S1 completado en `docs/audits/keycloak-spike-2026-12.md`: Keycloak aplazado y `modules/Apollo/Identity` conservado en el Tramo 1, con lo pendiente detenido; respaldos a R2, MVP en dos tramos, aislamiento multioperador diferido, gobernanza ligera). Actualización 2026-12-24: completado el spike S3 (`docs/audits/krayin-spike-2026-12.md`), se descarta Krayin, se cierra `#184` y todo el CRM (`M5`, `#36` a `#43`) pasa a después del MVP; el Tramo 2 queda solo con finanzas básicas sin pasarela, el perfil `Ventas` en `Identity` se conserva sin tocar código y Keycloak solo se reevaluará al abrir portales externos. Punto de partida: `docs/project/claude-code-handoff.md`.

Base integrada: `docs/development/core-foundation.md`, `docs/audits/aureus-adoption.md` y ADR-0017 (PR #66, issue #4 cerrado). No se adelantan los portales, la PWA ni producción. ADR-0025 restablece GitHub Actions como autoridad de integración, con filtros rápidos antes del push. El ruleset 24605906 de `main` debe requerir únicamente `ci-required` como check y exigir ramas actualizadas. Se conservan PR, conversaciones resueltas, ausencia de bypass y restricciones de borrado y force-push. La evidencia histórica de M0 permanece en `docs/project/m0-verification-2026-10-06.md`.

APOLLO-012/014 están integrados mediante PR #67/#68: React → OpenAPI → PHP → PostgreSQL → outbox desechable, con contrato, arquitectura y navegador verificados en `main` tras la corrección #70. Los issues #5 y #7 están cerrados. Véanse `docs/development/persistent-laboratory.md` y `docs/audits/atomic-frontend.md`; esto no constituye el catálogo turístico. APOLLO-015 quedó integrado mediante PR #69: ADR-0018 excluye temporalmente NativePHP/Barcode y el inventario, SBOM, fuentes, calidad, seguridad e integración quedaron verificados. El issue #8 está cerrado.

M1 está autorizado y en curso, sin el bloqueo anterior de protección de GitHub. APOLLO-020 empieza con el límite backend de identidad/membresía/capacidades descrito en `docs/development/identity-foundation.md`; no se da por terminado hasta verificar autenticación, administración auditada e interfaz. Cerrar M0 no certifica M1 ni autoriza producción.

M1 se ejecuta mediante el [plan de cierre por entregables](../docs/project/m1-delivery-plan.md),
aprobado el 2026-10-23. Hay tres frentes: A Identidad (#9), B Diseño/Aislamiento
(#12/#10) y C Contratos/Aceptación de plataforma (#11/#13/#14). Diseño y preparación
de aislamiento pueden avanzar con sus contratos actuales; su aceptación conjunta
sí verifica las rutas finales. CP1 consolida cambios pendientes, CP2 acepta cada
uno de los seis entregables y CP3 valida el candidato completo de M1; M2 puede iniciarse sin esperar ese cierre (ADR-0030).
Se conservan todos los requisitos y gates originales; no se crean nuevos milestones.

Base integrada: sesiones, administración, recuperación de contraseña e inscripción
MFA; recuperación personal HTTP/pantalla #116/#118/#119, dominio/persistencia de
rescate #120, registro de instalación #121 y lector nativo Windows #122.
Lifecycle local y observabilidad tienen hojas verificadas e integración previa
#106/#115/#117. Los parches de dependencias #124/#127 y el cliente administrativo
MFA #125 están integrados. #123 y #126 conservan su revisión/merge pendientes;
el mantenimiento tiene código local en una rama propia y hallazgos por resolver.
No se consideran pendientes de reconstrucción las piezas ya integradas.
Las seis issues siguen abiertas hasta acreditar sus propios criterios completos.

El incremento de sesiones de APOLLO-020 está integrado mediante PR #74: login/cookies/CSRF, revocación y validación MFA mediante HTTP real, sin entrypoint de producción ni usuarios reales. El enrolamiento backend está integrado mediante PR #75 y recuperación de contraseña mediante PR #76. `docs/development/session-authentication.md` y `docs/development/password-recovery.md` conservan controles y límites. La administración backend de membresías/paquetes/suplencias está integrada mediante PR #77 (`docs/development/membership-administration.md`); directorio e historial mediante PR #79 (`docs/development/membership-queries.md`). La verificación e integración de los incrementos siguientes se rastrean en issue #9.

El directorio e historial backend quedaron integrados mediante PR #79, el motor de alta canónica y bootstrap local explícito mediante PR #80 y la invitación HTTP mediante PR #81 (`docs/development/user-onboarding.md`). La consulta de eventos de seguridad está integrada mediante PR #82, rastreada en issue #9. El contrato API inicial, cliente TypeScript, documentación navegable y comprobaciones de conformidad/compatibilidad están integrados mediante PR #83 (`docs/development/platform-api-contract.md`). Faltan la aceptación integral, soporte temporal y cierre de recuperación completa; no reconstruir las pantallas ya integradas.

PR #86 integra el primer incremento de UI de acceso, con sesiones, MFA y pruebas
de navegador reales (`docs/development/session-access-ui.md`). Ese primer incremento
no incluía las interfaces de alta, administración, enrolamiento y recuperación. El incremento
de contexto/navegación usa un solo perfil vigente, revalida cada área y retira
el contexto ante rechazo; controles y límites en `docs/development/session-access-ui.md`.
Las interfaces administrativas, de enrolamiento MFA y de recuperación de contraseña
se integraron después mediante PR #98/#101/#103. Su integración no cierra la aceptación
integral de Identidad. Soporte temporal, recuperación completa y segregación
financiera se integraron después (PR #123, #126, #129, #131, #132 y #133); la
aceptación conjunta humana de Identidad y las otras cinco áreas de M1 siguen pendientes.
PR #87 integra los adaptadores externos de diagnósticos seguros de
APOLLO-025 (`docs/development/safe-producer-diagnostics.md`); #105/#115/#117
añadieron observabilidad, supervisión e incidente/recuperación. Falta aceptar la
combinación final de M1, no volver a implementar esas capacidades.

PR #88 integra el contrato read-only de descriptor y layout dedicado de
APOLLO-021/APOLLO-024 (`docs/development/deployment-descriptor.md`). El consumidor
CLI implementa configuración y caché por instalación; sus controles y límites están en
`docs/development/dedicated-runtime-bootstrap.md`. Ninguno sustituye el binding
inmutable de base, credenciales y recursos aislados, backup/restore ni el
lifecycle local preview/staging posteriormente integrado mediante #106. Los seis issues de M1 siguen abiertos.

El incremento de binding valida operador/instalación/base en el PDO real antes
de cargar proveedores y exige un rol PostgreSQL restringido. Su aprovisionamiento
explícito y pruebas desechables están en `docs/development/database-binding.md`.
No certifica aún la suite completa HTTP/colas/OS, backup/restore, migraciones o
el cierre de APOLLO-021; no cambia los criterios completos de M1.

## 1. Resultado esperado

Apollo será un ERP turístico modular, inicialmente desplegado para Alcega Travel y preparado para convertirse en un producto configurable para otros tour operadores dominicanos. Debe cubrir:

- reservaciones de transportes y excursiones;
- coordinación y seguimiento de la operación diaria;
- CRM y ventas B2B/B2C;
- agencias, pasajeros, proveedores, choferes y vehículos;
- catálogo turístico, contratos, tarifas y reglas de precio;
- facturación, cuentas por cobrar/pagar, ingresos, gastos y localización fiscal dominicana;
- incidencias, no-show, go-show y auditoría;
- reportes, notificaciones y migración controlada desde Travel Easy.

El objetivo no es reproducir Travel Easy. Apollo debe mantener sus capacidades necesarias, corregir sus limitaciones y reflejar la operación real del turismo receptivo.

### Alcance aprobado del MVP interno

El MVP incluye plataforma segura, catálogos y tarifas, reservaciones de traslados y excursiones, operaciones internas manuales y Finanzas básica sin pasarela en el Tramo 2 (precisión de 2026-12-24 en ADR-0029/0030). CRM (M5, pospuesto a después del MVP tras descartar Krayin en `#184`), portal B2B, PWA de choferes, venta directa B2C, optimización avanzada, nómina, presupuestos/cierres avanzados y emisión e-CF real se entregan después. La secuencia y el límite vinculante están en ADR-0011, ADR-0012, ADR-0029 y ADR-0030.

## 2. Decisión de plataforma

### Combinación aprobada

| Pieza | Uso en Apollo | Regla de integración |
| --- | --- | --- |
| AureusERP | Núcleo ERP y financiero: usuarios, roles, empresas, contactos, ventas, compras, facturas, pagos y contabilidad | Línea base fijada al commit `070cacc4ec39939ac3ddbf3f62cbad8bbd0000a9`. Se extiende con plugins/adaptadores; los upgrades requieren PR de compatibilidad y el núcleo no se altera salvo ADR excepcional. |
| Atomic CRM | Base de patrones y componentes para CRM, formularios, listas, actividad y pipeline | Se reutilizan componentes MIT seleccionados y adaptados al API de Apollo. No se conserva Supabase como segundo backend. Telemetría desactivada por defecto. |
| Voyant | Excluido del MVP | No incorporar código, paquetes, interfaz ni dependencias. El repositorio y su licencia no pudieron verificarse; solo queda como antecedente conceptual documentado en ADR-0010. |
| Krayin | Descartado tras el spike S3 (`#184`, `docs/audits/krayin-spike-2026-12.md`); queda solo como referencia funcional histórica | No incorporar código, paquetes ni su stack separado; al retomar CRM tras el MVP el punto de partida es CRM propio (ADR-0029 §5). |
| Bagisto | Futura capa B2C: catálogo público, checkout y experiencia de compra | Fase posterior. Consume el API de Apollo; no crea una contabilidad, cliente o inventario paralelo. |
| ERPNext | Referencia funcional de Desk, listas, filtros, calendario, Gantt y Kanban | GPL-3.0: referencia, no copia de código dentro del producto comercial. |
| Odoo | Referencia de CRM, actividad siguiente, vistas kanban, filtros y experiencia integrada | Community usa LGPL-3.0 y los add-ons pueden variar: referencia por defecto, sin copiar módulos. |
| 21st.dev | Fuente seleccionada de componentes e iconografía para el frontend | Revisión por componente de autor, licencia, dependencias, accesibilidad y atribución. No reutilizar demos, capturas o medios del marketplace. |

### Motivo

La combinación evita reconstruir contabilidad, seguridad y operaciones administrativas básicas, pero no fuerza el dominio turístico dentro de un modelo genérico. También impide que Apollo termine siendo varios sistemas independientes pegados entre sí.

### Restricción

El spike de plataforma quedó cerrado en ADR-0010. Ratificó AureusERP de forma condicionada, limitó Atomic a componentes/patrones seleccionados y excluyó Voyant del MVP. Antes de escribir funcionalidad se completará el entorno reproducible y el hardening de la línea base; cualquier capacidad que no supere aislamiento, extensibilidad o integridad contable se reemplaza mediante un módulo Apollo y se registra en un ADR.

## 3. Arquitectura objetivo

Se adopta un **monolito modular con arquitectura hexagonal/clean**, no un conjunto prematuro de microservicios. La separación visual se consigue con contratos, no acoplando el frontend a los modelos internos.

```mermaid
flowchart LR
    U[Usuarios internos y clientes] --> WEB[Frontend React/TypeScript]
    U --> ADM[Administración Filament]
    WEB --> API[API Apollo v1 / OpenAPI]
    ADM --> APP[Capa de aplicación]
    API --> APP
    APP --> DOM[Módulos de dominio Apollo]
    DOM --> PORTS[Puertos y contratos]
    PORTS --> AUR[AureusERP y persistencia]
    PORTS --> EXT[Travel Easy, DGII, correo y otros adaptadores]
    DOM --> OUTBOX[Outbox y eventos internos]
    OUTBOX --> JOBS[Colas, alertas, documentos y reportes]
```

### Capas

1. **Dominio:** reglas puras de reservación, precio, capacidad, agrupación, operación y contabilidad turística.
2. **Aplicación:** casos de uso, autorización, transacciones, idempotencia y orquestación.
3. **Puertos:** contratos que el dominio necesita de repositorios, facturación, mensajería y sistemas externos.
4. **Adaptadores:** Aureus/Eloquent, Travel Easy, DGII/e-CF, almacenamiento, correo y APIs.
5. **Interfaces:** REST/OpenAPI, webhooks, importadores y panel administrativo.
6. **Presentación:** frontend React reemplazable y panel Filament para superficies administrativas adecuadas.

### Reglas de modularidad

- Cada módulo posee sus migraciones, políticas, servicios, API, eventos y pruebas.
- Ningún módulo accede directamente a tablas internas de otro módulo.
- Los contratos públicos son versionados y probados.
- Los cambios de estado importantes publican eventos mediante outbox transaccional.
- Los comandos monetarios y de reservación aceptan claves de idempotencia.
- Los componentes frontend dependen de tipos generados desde OpenAPI, no de modelos PHP.
- Las decisiones visuales se encapsulan en tokens y componentes, permitiendo reemplazar todo el frontend sin reescribir reglas de negocio.

### Estructura conceptual del repositorio

```text
apps/
  core/                 AureusERP fijado + shell Laravel/Filament
  web/                  React/TypeScript para CRM, reservas y operaciones
modules/
  Apollo/*              plugins y módulos de dominio
packages/
  api-contracts/        OpenAPI, tipos y clientes generados
  ui/                   componentes propios y componentes 21st aprobados
  configuration/        reglas compartidas y feature flags
docs/
tests/
```

La estructura exacta se confirma después del spike para no pelear contra convenciones internas válidas de AureusERP.

## 4. Mapa de módulos

### Plataforma

- Identidad, autenticación, sesiones y MFA escalable según riesgo.
- Membresías separadas para empleados del operador, usuarios de agencias, choferes y futuros usuarios de proveedores.
- Perfiles de trabajo simples para la experiencia de usuario, paquetes versionados de capacidades para autorizar acciones y políticas contextuales para alcance, tiempo, estado y aprobación.
- Operadores/tenants, sucursales o centros como alcance organizacional, agencias externas, configuración y feature flags.
- Auditoría, archivos, notificaciones, plantillas y tareas programadas.
- Localización, monedas, impuestos y zona horaria.

### CRM y ventas

- **Inbox comercial y captura:** entrada multicanal con fuente, asignación, deduplicación asistida y trazabilidad de primera recepción.
- **Cuentas, agencias y contactos 360°:** partes canónicas con jerarquías, roles, salud y revisiones de cuenta.
- **Leads, oportunidades y requerimiento turístico:** captura progresiva para B2B, B2C, grupos, VIP y ventas adicionales; el Lead es opcional cuando la demanda ya está calificada.
- **Actividades y comunicaciones:** próxima acción, planes, SLA, calendario laboral, cobertura de ausencias y bandeja `Mi trabajo`.
- **Cotización turística:** versiones y opciones sobre el catálogo/tarifario común, con vigencia, disponibilidad explícita y separación entre vista externa y costo/margen interno.
- **Reglas comerciales y aprobaciones:** solicitudes de factibilidad y excepciones de descuento, margen, crédito, gratuidad o condiciones especiales.
- **Traspaso a Reservas:** aceptación/devolución estructurada, conversión idempotente y resumen posterior de solo lectura.
- **Desarrollo de cuentas y analítica:** pipeline, forecast, conversión, velocidad, margen, atribución, postventa, reactivación y upsell/cross-sell.

Una oportunidad o cotización no es una reserva ni garantiza capacidad. La especificación funcional está en `docs/product/commercial-crm-operating-model.md` y la separación oportunidad → cotización → traspaso → reserva queda fijada en ADR-0009.

### Datos maestros turísticos

- Separación explícita entre **geografía administrativa**, **destino turístico/comercial**, **esquema de zonificación**, **zona tarifaria** y **lugar exacto**; ninguna división político-administrativa determina por sí sola un precio.
- Catálogo nacional canónico de países, provincias, municipios, distritos, sectores, aeropuertos, puertos, hoteles/alojamientos y lugares de interés, reutilizable entre operadores sin compartir su configuración comercial privada.
- Destinos turísticos amplios para navegación y reportes —por ejemplo Punta Cana, Gran Santo Domingo, La Romana, Puerto Plata, Samaná, Cibao y Suroeste— separados de las zonas que realmente calculan tarifas.
- Esquemas de zonas tarifarias propios de cada operador, versionados y con vigencia. Un contrato o proveedor puede heredar el esquema base y sobrescribir únicamente sus diferencias sin crear otro catálogo de lugares.
- Membresía de cada lugar en una zona dentro de un esquema y periodo determinados, con alias, coordenadas, instrucciones de acceso, procedencia, estado de verificación y aprobación humana.
- Aeropuertos, puertos y terminales se modelan como **hubs/puntos exactos**, no como zonas hoteleras obligatorias. Un hub puede servir a muchas zonas y una zona puede tener varios hubs preferidos.
- Corredores y tarifas compatibles con `punto ↔ punto`, `hub ↔ zona` y `zona ↔ zona`, por modalidad, vehículo/capacidad, canal, agencia, contrato, moneda y vigencia.
- Cargos adicionales por lugar, zona, puerto, horario, acceso, espera, peaje o condición, siempre desglosados y explicables.
- Excursiones, categorías, horarios, puntos de recogida y restricciones.

#### Zonificación turística y tarifaria configurable

Apollo no utilizará una única lista global de “zonas turísticas” como si fuera geografía oficial. Mantendrá dos capas: un catálogo territorial y de lugares compartido, y una superposición tarifaria privada por operador/contrato. Esto permite que dos tour operadores agrupen los mismos hoteles de forma diferente sin duplicarlos ni alterar su dirección administrativa.

La resolución de una ruta seguirá esta precedencia y nunca seleccionará silenciosamente la zona más cercana:

```text
excepción autorizada del lugar exacto
→ tarifa hub–zona
→ tarifa zona–zona
→ tarifa del corredor
→ solicitud de factibilidad manual
```

La distancia geométrica solo puede generar una sugerencia. Peajes, tiempo realista, acceso a complejos, ventanas portuarias, esperas, tipo de vía y costos de proveedor forman parte de la validación. Si no existe una tarifa autorizada compatible, Comercial abre factibilidad y no puede emitir una cotización con un precio inventado. Reservaciones también abre o enlaza la factibilidad, pero una reserva manual urgente puede confirmarse excepcionalmente con importe vacío después de una advertencia y una confirmación adicional; queda marcada como `tarifa pendiente` hasta que se registre y congele el precio acordado.

Una subzona se promueve a zona tarifaria solo cuando existe una diferencia comprobable de tarifa/contrato, costo o tiempo operativo, restricción de acceso, recargo o necesidad recurrente de planificación. En caso contrario permanece como alias, sector o subárea. Los umbrales de separación se definen con tarifarios y costos reales del operador, no se codifican como una regla nacional fija.

Catálogo dominicano inicial de corredores candidatos, sujeto a validación con tarifas y servicios reales antes de activarse:

| Destino/corredor | Subzonas operativas candidatas | Hubs relacionados, no zonas heredadas |
| --- | --- | --- |
| Costa Este | Punta Cana/Cap Cana, Cabeza de Toro, Bávaro–El Cortecito–Los Corales, Arena Gorda, Macao, Uvero Alto y Miches | PUJ y puertos/terminales aplicables |
| Gran Santo Domingo y sureste | Santo Domingo ciudad, Boca Chica/La Caleta, Juan Dolio/Guayacanes y San Pedro de Macorís | SDQ, JBQ y puertos de Santo Domingo/Boca Chica |
| La Romana | La Romana ciudad, Casa de Campo y Bayahíbe/Dominicus | LRM y terminales marítimas de La Romana/Bayahíbe |
| Costa Norte | Puerto Plata–Playa Dorada/Costa Dorada, Cofresí/Maimón, Sosúa, Cabarete, Río San Juan/Playa Grande y Punta Rucia/Luperón | POP, Amber Cove, Taino Bay y otros puntos de embarque |
| Samaná | Las Terrenas/Cosón/El Portillo, Samaná ciudad/bahía y Las Galeras | AZS y terminales/embarcaderos; Cayo Levantado se trata como lugar con tramo marítimo |
| Cibao y montaña | Santiago, Jarabacoa y Constanza | STI y puntos de encuentro aplicables |
| Suroeste y expansión | Barahona, Pedernales/Cabo Rojo, Montecristi y otros destinos con demanda contractual | aeropuertos/puertos efectivos según el servicio |

La administración funcional permitirá a un usuario autorizado crear lugares, mantener alias, proponer o aprobar su zona, definir vigencias y visualizar qué rutas/tarifas quedarían sin cobertura. Publicar un cambio crea una versión nueva: no recalcula silenciosamente reservas confirmadas ni reescribe el historial.

### Proveedores y capacidad

- Compañías proveedoras de transporte y excursiones.
- Contratos, vigencias, monedas, tarifas, capacidad y servicios autorizados.
- Choferes, vehículos, disponibilidad, capacidades, equipaje y restricciones.
- Diferenciación entre flota propia y servicio externalizado.

### Reservaciones y precios

- Cabecera común con código automático, tipo y titular obligatorio; contactos, pasajeros, idioma opcional, miembros y notas públicas/internas.
- Canal B2B/agencia o B2C/directo separado de la atribución a contacto de agencia, representante interno u oficina.
- Transfer de llegada, salida, interhotel/local e interpuerto, clasificado automáticamente por origen/destino.
- Itinerarios de una o más rutas no necesariamente continuas, con encargado y cantidades sobrescribibles por tramo.
- Las rutas se agregan, modifican o eliminan únicamente dentro de `Editar reserva`; no tienen suspensión individual y toda eliminación conserva la versión anterior.
- Modalidad privada/compartida y filtrado estricto de tarifarios compatibles.
- Excursiones de día completo o múltiples horarios, con disponibilidad, restricciones, turno y punto de recogida precargado/protegido.
- Unidades de cobro: persona, niño/adulto, grupo, unidad, vehículo o buggy.
- Reglas, recargos, descuentos, impuestos, moneda, vigencia y desglose explicable.
- Condición de cobro, pagos y estado financiero derivados, con reembolso reservado a Contabilidad.
- Historial campo a campo y restauración segura como nueva revisión.
- Vigencia separada en `Activa`, `Suspendida · pendiente de reprogramación` y `Cancelada`: suspender afecta la reserva completa y admite motivo opcional; cancelar es definitivo y exige justificación.
- Reactivación de una reserva suspendida después de editar los nuevos datos y revalidar disponibilidad, restricciones, tarifa y compatibilidad operativa; una cancelada no se reactiva.
- Calendario, búsqueda por criterio, detalle pseudo-voucher, PDF y acciones rápidas `Editar`, `Imprimir`, `Suspender`, `Reactivar` y `Cancelar` según estado/permisos; `Reactivar` solo se ofrece a reservas suspendidas.

La especificación detallada y sus escenarios de aceptación están en `docs/product/reservations-business-rules.md` y la decisión estructural en ADR-0006.

### Operaciones

- Un solo contexto operacional con espacios de planificación, coordinación, despacho, control en vivo, excepciones y costos/cierre.
- Separación entre la ruta reservada, el servicio operativo, la misión ejecutable, sus paradas y los eventos auditables.
- Torre de control diaria de transportes y excursiones con prioridades para los próximos 60/120 minutos, riesgos, retrasos e incidencias.
- Composición de misiones y sugerencias de agrupación para compartidos; misión exclusiva para privados.
- Asignación de chofer, vehículo o proveedor externo mediante restricciones de capacidad, equipaje, habilitación, disponibilidad, acceso, contrato y ventana horaria.
- Flujo de externalización con oferta, aceptación/rechazo/expiración, cascada de proveedores y evidencia; excursiones con transporte incluido no reciben recursos propios ficticios.
- Estados separados de planificación, ejecución, riesgo y confirmación de proveedor; proyección simplificada para Reservaciones.
- Servicios no previstos, reposicionamientos, rescates, incidencias, no-show y go-show con investigación y regularización.
- Costos estimados, comprometidos y reales por misión, con reparto explícito a reservas y validación posterior por Contabilidad.
- Optimización asistida y explicable: el sistema propone y el coordinador aprueba hasta que exista evidencia para ampliar la automatización.
- PWA instalable para choferes con asignaciones, navegación, estados secuenciales, espera, incidencias, gastos y sincronización tolerante a conectividad intermitente.

La especificación detallada está en `docs/product/operations-business-rules.md`; el modelo operacional y la estrategia móvil están fijados en ADR-0007 y ADR-0008.

### Finanzas y cumplimiento

- **Núcleo contable y dimensiones:** un solo libro de doble partida en AureusERP, con periodos, monedas, centros de costo y dimensiones por agencia, canal, reserva, servicio, ruta, excursión, zona y proveedor.
- **Facturación turística:** candidatos facturables derivados de políticas, vigencia de la reserva y servicios ejecutados; las reservas suspendidas o canceladas quedan excluidas de nuevos candidatos y consolidaciones. Incluye factura B2B individual o consolidada, B2C, recibo posterior al pago, notas y trazabilidad línea → reserva/servicio.
- **Cuentas por cobrar y cobranzas:** vencimientos, aging, estados de cuenta, pagos parciales, anticipos, créditos no aplicados, disputas, promesas, exposición y límites de crédito de agencias.
- **Cuentas por pagar y proveedores:** validación de tarifa + servicio ejecutado + documento, obligaciones, discrepancias, corridas de pago, anticipos y liquidaciones agrupadas sin perder detalle.
- **Tesorería, caja y bancos:** recibos, desembolsos, transferencias, cierres de caja, estados bancarios, partidas no identificadas y conciliación explicable.
- **Gastos y anticipos:** caja chica, anticipos a empleados/choferes, combustible, peajes, estacionamiento, espera, emergencias y soportes/aprobaciones.
- **Presupuesto y pronóstico:** versiones presupuestarias, presupuesto vs comprometido/real/pronosticado y proyección móvil de caja recomendada a 13 semanas.
- **Nómina financiera:** control quincenal, obligación, fondeo, pago y conciliación; RR. HH. conserva empleados, contratos, asistencia y novedades.
- **Cierre, cumplimiento y reportes:** cierres, documentación, auditoría, rentabilidad turística y estados financieros reconciliados.
- **Localización dominicana:** adaptador e-CF/DGII versionado, idempotente y sujeto a certificación y validación fiscal vigente.

Facturación, estado fiscal, entrega, cobro y conciliación mantienen estados independientes. La posición de caja, el flujo de efectivo contable y el pronóstico de liquidez tampoco se mezclan. Operaciones entrega costos estimados, comprometidos y reales; Finanzas valida, contabiliza y paga. Reservaciones no ejecuta reembolsos y Comercial solo consume crédito/facturación mediante proyecciones autorizadas.

La especificación aprobada para planificación está en `docs/product/finance-operating-model.md`. ERPNext y Odoo aportan patrones funcionales; Voyant no aporta código ni contratos al MVP. Ninguna referencia introduce un segundo libro contable.

### Reportes y producto

- Manifiestos y operativa diaria.
- Rentabilidad por agencia, canal, excursión, ruta y proveedor.
- Cumplimiento operativo, incidencias, no-show/go-show y puntualidad.
- Paneles configurables por rol.
- Configuración por operador sin código y temas intercambiables.

## 5. Modelo de frontend

### Principios temporales

- Paleta neutral; identidad final aplazada.
- Tokens semánticos: `background`, `surface`, `foreground`, `muted`, `border`, `primary`, `success`, `warning`, `danger` e `info`.
- Ningún módulo usa colores de marca o hexadecimales directamente.
- Densidad operativa media/alta, con jerarquía clara y pocas decoraciones.
- Una sola familia de iconos durante cada versión del producto.
- Tablas y listas para volumen; kanban solo donde el estado sea el eje real del trabajo.
- Vista calendario/timeline para servicios fechados; no convertir todo en tarjetas.
- Navegación por teclado, foco visible, textos claros, contraste AA y objetivos táctiles adecuados.

### Superficies

- **React:** reservaciones, tablero operativo, CRM, incidencias, go-show y seguimiento en vivo.
- **PWA de choferes:** aplicación web móvil instalable, construida sobre los mismos contratos y con permisos mínimos; su primera entrega posterior al MVP no crea aplicaciones nativas separadas.
- **Filament:** configuración, catálogos administrativos, contabilidad y back-office mientras sea suficiente.
- **Portal B2B de agencias:** superficie externa separada del back-office, sobre los mismos contratos y datos canónicos, con membresías, visibilidad y edición limitadas por agencia.
- **Portal B2C:** separado del back-office, futuro, basado en Bagisto o una capa headless.
- **Design system:** paquete propio; 21st.dev funciona como fuente curada, no como dependencia visual en tiempo de ejecución.

### Referencias seleccionadas

- Atomic CRM: componentes reemplazables, formularios, activity feed, contactos y pipeline.
- Voyant: antecedente conceptual histórico únicamente; queda fuera de la implementación y de las dependencias del MVP.
- Odoo: próxima actividad, filtros, kanban y navegación integrada.
- ERPNext: vistas alternables de lista, reporte, calendario, Gantt y kanban.
- Krayin: atributos configurables y administración de pipeline.
- Bagisto: patrón de shell administrativo, sidebar, command palette y futura separación storefront/admin.

El análisis detallado está en `docs/design/frontend-reference-research.md`.

## 6. Flujos verticales prioritarios

### Corte 1: llegada aeroportuaria completa

Agencia/contacto o venta directa → titular → reserva con una o más rutas → clasificación de llegada → modalidad → tarifa compatible → confirmación → calendario/tablero del día → asignación propia/externa → alerta → ejecución → factura/costo → margen.

Este corte valida casi toda la arquitectura y debe completarse antes de abrir muchos módulos en paralelo.

### Corte 2: excursión con cobro por vehículo

Titular + contacto → excursión/fecha disponible → validación de restricciones → turno y pickup precargados → selección de buggy doble/familiar → ocupantes separados de unidades facturables → proveedor interno → operación → costo → factura/voucher.

### Corte 3: go-show

Aparición no prevista → búsqueda/detección de ausencia → autorización provisional → servicio → alta/regularización de reserva → investigación de correo/agencia → resolución y auditoría.

### Corte 4: servicio compartido

Reservas compatibles → servicios operativos → sugerencia de misión y paradas → revisión humana → validación de capacidad/equipaje/ventana/proveedor → asignación → manifiesto → seguimiento → reparto de costo.

### Corte 5: misión externalizada

Servicio sin capacidad propia → proveedor sugerido por contrato/desempeño/costo → oferta → aceptación o cascada al siguiente → datos operativos → seguimiento de SLA → costo comprometido/real → entrega a Contabilidad.

### Corte 6 (posterior al MVP): ejecución desde la PWA

Asignación → aceptación del chofer → navegación → llegada y espera → pasajero abordó → servicio → finalización/incidencia/gasto → sincronización idempotente → cierre por Operaciones.

### Corte 7: venta turística y traspaso a Reservaciones

Consulta B2B/B2C → oportunidad → requerimiento turístico → cotización versionada → aprobación de excepciones → aceptación formal → expediente de traspaso → validación por Reservaciones → creación idempotente de una o varias reservas → proyección posterior de solo lectura al CRM.

### Corte 8: facturación B2B y cobranza

Reserva activa + servicio elegible según contrato/resultado operativo → candidato facturable idempotente → validación de comprador, tarifa, moneda e impuestos → consolidación por agencia/corte → factura interna del MVP → envío → vencimiento y seguimiento → pago parcial/total → recibo → aplicación → conciliación bancaria. El e-CF solo sustituye el documento interno después de su activación certificada. Una reserva suspendida o cancelada se excluye antes de crear o consolidar el candidato.

### Corte 9: costo y pago de proveedor

Costo estimado/comprometido de Operaciones → servicio ejecutado → candidato de CxP → factura o soporte del proveedor → comparación tarifa + ejecución + importe → discrepancia/aprobación → obligación → corrida de pago → desembolso → conciliación.

### Corte 10 (posterior al MVP): presupuesto y caja proyectada

Presupuesto versionado → aprobación → compromisos/real provenientes del libro → CxC/CxP/nómina/impuestos proyectados → pronóstico móvil de caja → escenarios → desviación explicada → acción de tesorería aprobada, sin modificar el libro desde el pronóstico.

### Corte 11 (posterior al MVP): reserva desde una agencia externa

Agencia activa → invitación y membresía → perfil Administrador/Agente/Consulta → borrador → presentación con titular y datos mínimos → código y plazo visible → validación de tarifa/disponibilidad → aceptación de Reservaciones → bloqueo directo por tiempo, estado o proximidad del servicio → solicitud de cambio posterior → resolución e historial. El flujo nunca expone proveedor, costo, margen, notas internas ni datos de otra agencia.

### Corte 12: suspensión y reprogramación antes del servicio

Reserva activa → acción `Suspender` desde calendario/detalle → motivo opcional → vigencia `Suspendida · pendiente de reprogramación` → exclusión de operación activa y nuevos candidatos facturables → edición de la reserva/rutas con los nuevos datos → revalidación de disponibilidad, restricciones, tarifa y compatibilidad operativa → `Reactivar` → nueva revisión y servicios operativos vigentes. `Cancelar` exige justificación, es definitivo y nunca se usa como pausa.

## 7. Fases

### Fase 0 — Descubrimiento y prueba de fundamentos

- Crear repositorio, estrategia de ramas y documentación base.
- Mantener AureusERP fijado a `070cacc4ec39939ac3ddbf3f62cbad8bbd0000a9`, registrar cada componente Atomic seleccionado y fijar las demás dependencias aprobadas.
- Ejecutar AureusERP en un entorno desechable y auditar plugins, permisos, contabilidad, PostgreSQL y pruebas.
- Verificar si AureusERP permite extender identidad, membresías, capacidades y políticas sin modificar el núcleo; documentar mediante ADR cualquier capa anticorrupción necesaria.
- Mantener Voyant fuera del grafo de dependencias; cualquier reconsideración exige un nuevo spike con fuente y licencia verificables.
- Probar la integración React ↔ API ↔ Aureus con un recurso trivial.
- Elaborar inventario SPDX, SBOM inicial y registro de procedencia.
- Mantener registradas y verificables las decisiones P0 ya aprobadas.

**Salida:** decisión técnica ratificada o corregida mediante ADR, sin funcionalidad de negocio.

### Fase 1 — Fundación de plataforma

- Identidad, autenticación, recuperación, sesiones y MFA escalable.
- Membresías por operador, sucursal/centro, agencia y asignación operacional, con selección explícita del contexto activo.
- Perfiles de trabajo predefinidos, paquetes versionados de capacidades, alcances, políticas contextuales, delegaciones temporales y matrices de aprobación.
- Autorización por recurso y campo aplicada en casos de uso/API, DTOs por audiencia, `default deny` y auditoría de accesos/cambios sensibles.
- Pruebas de tenant boundary, agencia, sucursal, propiedad, ventana temporal, estado y segregación de funciones.
- OpenAPI, errores consistentes, paginación, filtros e idempotencia.
- Validación local antes del push y entornos local/preview/staging.
- Tokens neutrales, shell React, Storybook y primeros componentes aprobados.
- Observabilidad base con IDs de correlación, logs estructurados y métricas RED.

**Salida:** plataforma desplegable y vacía donde un usuario solo puede ver y ejecutar las capacidades de una membresía activa; los cruces de operador/agencia y las elevaciones no autorizadas fallan mediante pruebas negativas.

**Ejecución:** tres frentes y checkpoints CP1/CP2/CP3 en `docs/project/m1-delivery-plan.md`.
Cada issue se acepta por su propio resultado; el hito exige la combinación final
de las seis. La recuperación excepcional no bloquea la construcción independiente
de tokens/componentes o fixtures de aislamiento. No se difiere seguridad aprobada.

### Fase 2 — Primer corte vertical

- Datos maestros mínimos de área administrativa, destino, esquema tarifario, zona, hub/aeropuerto, hotel, agencia/cliente y proveedor.
- Un esquema tarifario del operador con membresías de lugares versionadas y una tarifa `PUJ → zona` resuelta de forma explicable.
- Reserva de llegada, precio, servicio operativo/misión mínimos, asignación y documento financiero mínimo.
- Pruebas de ocultamiento de proveedor, aislamiento del esquema entre operadores, ausencia de precio cuando no hay cobertura e idempotencia.

**Salida:** una llegada recorre el sistema de extremo a extremo en staging.

### Fase 3 — Reservaciones y catálogo turístico

- Todos los tipos de transporte.
- Excursiones, horarios y puntos de recogida.
- Motor de precios por persona/grupo/unidad/vehículo.
- Configuración funcional de destinos, lugares, hubs, esquemas, zonas, alias, membresías, corredores y excepciones, sin requerir intervención técnica ordinaria.
- Contratos, tarifas, recargos y vigencias con herencia controlada y sobrescrituras por proveedor/agencia.
- Resolución explicable lugar/hub/zona/corredor, detección de rutas sin cobertura, factibilidad manual y análisis de impacto antes de publicar cambios.
- Cálculo y revalidación de precio, confirmación, edición de rutas, suspensión/reactivación de la reserva completa y cancelación definitiva; la cotización comercial versionada pertenece a CRM.
- Bandeja de pendientes de reprogramación y acciones contextuales del calendario; el motivo de suspensión es opcional y el de cancelación obligatorio.

### Fase 4 — Operaciones internas del MVP

M4 se reduce a operaciones manuales #27–#29 (APOLLO-050–052) y, de #33 (APOLLO-057), no-show, go-show y servicio urgente. Se difieren #30 (APOLLO-053), #31 (APOLLO-054), #32 (APOLLO-056), #34 (APOLLO-058) y el resto de APOLLO-057.

- Servicio operativo, misión, parada, asignación y eventos manuales como fundamento (#27/APOLLO-050).
- Torre de control manual con lista diaria y asignación manual, incluido el proveedor externo cuando corresponda (#28/APOLLO-051 y #29/APOLLO-052).
- No-show, go-show y servicio urgente (#33/APOLLO-057).
- Se difieren planificación D-7/D-2, costos/cierre operacional, cascada y confirmación de proveedores externos, alertas en vivo, incidencias restantes, agrupación/asignación asistidas, manifiestos, exportaciones, KPIs y comunicación operacional.

La optimización avanzada, el GPS permanente en segundo plano y la comunicación predictiva al pasajero se incorporan solo después de validar datos, reglas, privacidad y retorno operativo.

### Fase 5 — CRM y ventas

> Alcance vigente (precisión 2026-12-24 de ADR-0029/0030): el CRM completo (`M5`, `#36` a `#43`) sale del MVP y pasa a después del MVP. Krayin queda descartado y `#184` cerrado (`docs/audits/krayin-spike-2026-12.md`); cuando se retome tras el MVP el punto de partida es CRM propio según ADR-0029 §5 (el detalle siguiente permanece como especificación futura).

- **Cuentas, agencias y contactos 360°:** maestro canónico de Partes, segmentación, jerarquías y permisos.
- **Inbox comercial y captura:** fuentes, detección de duplicados, asignación y cobertura de ausencias.
- **Leads, oportunidades y requerimiento turístico:** pipeline B2B/B2C/grupos/VIP con formularios progresivos.
- **Actividades y comunicaciones:** próxima acción, `Mi trabajo`, SLA y motivos terminales estructurados.
- **Cotización turística:** versiones, opciones, vigencia, disponibilidad, documentos y evidencia de aceptación.
- **Reglas comerciales y aprobaciones:** factibilidad y excepciones dentro de políticas de tarifa, margen, descuento, crédito y gratuidad.
- **Traspaso a Reservas:** aceptación o devolución, validación de datos mínimos y conversión idempotente.
- **Desarrollo de cuentas y analítica:** postventa, upsell/cross-sell y métricas que distinguen cotizado, aceptado, reservado, facturado y cobrado.

**Salida:** una venta B2B/B2C recorre el CRM hasta una o varias reservas previstas, cada una creada una sola vez después de la aceptación de Reservaciones, sin duplicar partes, tarifas, capacidad ni datos financieros.

### Fase 6 — Finanzas del MVP

- Resolver decisiones financieras y probar en AureusERP integridad, extensibilidad, multimoneda, aislamiento, cierres e idempotencia antes de construir extensiones.
- Configurar el único núcleo contable, dimensiones analíticas, periodos y saldos de apertura reconciliados.
- Construir candidatos de facturación turística, facturas B2B/B2C, consolidación, notas, entrega y trazabilidad hacia reserva/servicio.
- Mantener el límite e-CF/DGII como adaptador separado y desactivado; las facturas/recibos internos no se presentan como documentos aceptados por DGII.
- Completar CxC, cobranzas, crédito de agencias, anticipos, pagos no aplicados y disputas.
- Completar tesorería, caja, bancos, pasarelas, pagos, reembolsos y conciliación.
- Completar CxP y liquidación de proveedores contra contrato/tarifa, ejecución y soporte.
- Completar gastos, anticipos, caja chica y liquidaciones operativas.
- Completar conciliación y reportes básicos suficientes para demostrar la trazabilidad del MVP.

**Salida:** se demuestra trazabilidad reserva/servicio → factura → cobro → banco → conciliación → asiento y servicio/proveedor → costo → obligación → pago → conciliación. Los reportes por dimensión reconcilian con el libro general, ningún reintento duplica documentos o movimientos y las acciones sensibles respetan segregación de funciones.

### Fase 7 — Portales, movilidad y venta directa posteriores al MVP

- Portal B2B de agencias con membresías, creación/presentación de reservas, plazo de edición, solicitudes de cambio e historial filtrado.
- PWA de choferes con mínimo privilegio, conectividad intermitente y navegación externa.
- Catálogo/checkout conectado al mismo inventario lógico y motor de precios.
- Portal del cliente, pagos y documentos.
- Bagisto solo después de validar que no duplica el núcleo Apollo.

### Fase 8 — Finanzas avanzadas y cumplimiento fiscal

- Integración y activación certificada de e-CF/DGII mediante el adaptador versionado.
- Presupuestos, variaciones y pronóstico de caja avanzado.
- Nómina financiera integrada con RR. HH. sin duplicar empleados, asistencia o contratos.
- Cierres avanzados, auditoría y reportes financieros completos.

### Fase 9 — Migración y transición desde Travel Easy

- Extracción en modo lectura, diccionario y perfil de calidad.
- Identidades estables o fingerprint temporal compuesto.
- Ensayos repetibles e idempotentes con reporte de diferencias.
- Piloto de 2–3 días, reconciliación de reservas/servicios/finanzas y rollback.
- Cambio de fuente oficial solo con aprobación explícita.

### Fase 10 — Producto multioperador

- Configuración por tenant, feature flags, onboarding, temas y branding.
- Estrategia de despliegue/backup/restore por operador.
- Licenciamiento comercial y entitlements separados para asientos internos, agencias B2B, choferes, proveedores y soporte; términos y documentación.
- Métricas de adopción sin telemetría de terceros no aprobada.

## 8. Estrategia de tenants

Decisión aprobada: una base de datos o despliegue por operador, con un solo código y configuración por tenant. Esto reduce el riesgo de fuga entre empresas durante el arranque. La arquitectura será tenant-aware desde el principio para permitir una plataforma compartida en el futuro, pero no se afirmará aislamiento por filas hasta demostrarlo con pruebas automáticas y revisión de seguridad.

Dentro de un tenant, una sucursal o centro es un alcance organizacional y una agencia es una organización externa asociada, no un rol ni un tenant implícito. Una identidad podrá tener varias membresías, incluso con una misma agencia frente a distintos operadores, pero deberá actuar bajo un contexto explícito y nunca heredar acceso entre tenants.

ADR-0003 registra esta decisión como aceptada. Migrar a una base compartida exige un ADR posterior, pruebas negativas de aislamiento, plan reversible y necesidad comercial demostrada.

## 9. Seguridad, privacidad y auditoría

### Modelo de identidad, perfiles y autorización

Apollo adopta un modelo híbrido que conserva la sencillez visible de `perfil + centro` observada en Travel Easy, pero no usa esas etiquetas como única barrera de seguridad:

```text
identidad activa
+ membresía vigente y contexto seleccionado
+ capacidad incluida en un paquete versionado
+ alcance coincidente
+ política de tiempo/estado/relación satisfecha
+ aprobación cuando corresponda
= acción autorizada sobre una proyección de campos permitida
```

- El **perfil de trabajo** determina inicio, navegación, paneles y acciones frecuentes; no concede por sí solo acceso en el backend.
- Los **paquetes de capacidades** representan acciones de negocio y se asignan a una membresía, no como permisos sueltos permanentes por usuario.
- El **alcance** limita operador, sucursal/centro, agencia, equipo, registros propios/asignados o misiones del chofer.
- Las **políticas contextuales** evalúan relación con el recurso, estado, tiempo, proximidad del servicio, bloqueo operativo, emisión financiera y límites monetarios.
- Las **proyecciones por audiencia** excluyen campos internos antes de serializar; ocultar un botón nunca sustituye la autorización del caso de uso.
- Las **delegaciones y suplencias** son temporales, fechadas, justificadas, revocables y auditadas.
- La configuración se presenta como opciones de negocio comprensibles; el MVP no expone un lenguaje arbitrario de reglas ni una matriz irrestricta de permisos.

#### Perfiles de trabajo iniciales

| Perfil | Alcance y capacidades predeterminadas | Límites obligatorios |
| --- | --- | --- |
| Reservaciones | Reservas del operador/sucursal, rutas, datos comerciales permitidos, cancelación justificada y pagos si recibe el paquete correspondiente | no cambia ejecución operativa ni reembolsa |
| Operaciones | servicios, misiones, recursos, despacho, seguimiento, incidencias y costos operativos permitidos | no modifica tarifa comercial, crédito, factura ni pago |
| Ventas | oportunidades propias/asignadas, cotizaciones y traspasos; gerente mediante capacidades adicionales | no edita reservas aceptadas ni estados/finanzas ajenos |
| Finanzas | superficie financiera con paquetes separados de Facturación/CxC, CxP y Tesorería | no altera operación; las excepciones gerenciales iniciales se remiten al Administrador general |
| Administrador general | acceso transversal a todas las áreas, miembros, configuración, catálogos, auditoría, reportes y aprobación gerencial inicial | toda mutación usa el caso de uso autorizado, conserva motivo e historial y nunca elude invariantes ni borra evidencia |
| Administrador de agencia | miembros de su agencia y todas las reservas/documentos externos permitidos de esa agencia | sin acceso interno ni a otras agencias |
| Agente de agencia | crear/presentar reservas y consultar las propias; cobertura del equipo configurable | edición sujeta a ventana, estado y campos permitidos |
| Consulta de agencia | lectura de reservas y documentos externos permitidos | sin mutación |
| Chofer | misiones asignadas y transiciones/evidencias permitidas en la PWA | sin precios, crédito, margen, notas ajenas ni otros servicios |
| Soporte Apollo | diagnóstico técnico temporal mediante acceso just-in-time | sin acceso comercial cotidiano; exige ticket/motivo, aprobación, expiración y auditoría |

Una persona puede combinar perfiles o paquetes cuando el operador sea pequeño. En la etapa inicial, el Administrador general concentra acceso transversal, auditoría y aprobación gerencial por decisión del propietario; esa concentración no lo convierte en un bypass técnico. Todas sus acciones sensibles quedan justificadas y auditadas, respetan invariantes y podrán separarse en perfiles gerenciales específicos cuando el operador crezca.

#### Edición de reservas por agencias

- En borrador, la agencia edita libremente dentro de sus campos externos.
- Al presentar, Apollo fija `submitted_at`, genera el código y muestra el plazo restante; editar no reinicia el contador.
- El fin de edición directa es el primer evento entre: `submitted_at + 24 h`, aceptación de Reservaciones, corte previo al servicio configurado, bloqueo operativo o emisión financiera incompatible.
- Los cambios de fecha, producto, ruta, origen/destino, modalidad o pasajeros siempre recalculan y revalidan tarifa, restricciones y disponibilidad; nunca conservan una confirmación incompatible.
- Después del bloqueo, la agencia crea una solicitud de cambio. Reservaciones la acepta, ajusta o rechaza con motivo e historial; no se sobrescribe silenciosamente la reserva.
- Los campos de bajo riesgo editables y los cortes previos al servicio se configuran por operador/producto dentro de límites seguros definidos por Apollo.

#### Administración y gobierno

- El Administrador general gestiona usuarios, configuración y aprobaciones gerenciales iniciales, y además incorpora la función de consulta/auditoría; no existe un rol separado de `Dirección/Auditoría` en el MVP.
- El acceso visual a todas las áreas no concede escritura directa sobre tablas ni permite saltar los casos de uso, motivos, historial o reglas de estado.
- Los perfiles y paquetes son versionados. Cambiarlos registra actor, fecha, motivo, versión anterior/nueva y membresías afectadas.
- ADR-0016 fija la decisión inicial; APOLLO-020 la convierte en una matriz ejecutable de capacidades, alcances y pruebas negativas antes de implementar funciones sensibles.
- ADR-0027 (decisión aprobada el 2026-12-02, implementación pendiente) fija, para cerrar B4 de #10, dos cuentas de sistema por instalación en Linux (control y runtime), lanzadas con unidades systemd fijas y autorizadas con sudo de comandos exactos; Windows queda como incremento diferido fuera del criterio de #10.
- ADR-0021 aprueba la recuperación tras perder autenticador y todos los códigos: verificación personal externa y constancia del Administrador general, revocación de sesiones y nueva inscripción MFA obligatoria, sin cambiar permisos. Si el único administrador perdió acceso, corresponde un procedimiento local exclusivo del propietario, auditable y sin recuperación automática por correo. La recuperación personal y el rescate local del propietario están integrados (PR #116-#123, #126 y #132) y la auditoría CP2 no halló brechas funcionales; solo permanece pendiente la aceptación conjunta humana de APOLLO-020.

### Controles transversales

- Threat model STRIDE por límite de confianza.
- Autorización por recurso y acción, no solo por visibilidad de menú.
- Aislamiento entre operadores y pruebas negativas obligatorias.
- Cifrado en tránsito y reposo; secretos fuera del código.
- Datos de pasajeros minimizados, clasificados y con retención definida.
- Los proveedores internos se excluyen de serializers, plantillas y APIs del cliente.
- Auditoría append-only para cambios de estado, precio, asignación y finanzas.
- Logs sin PII ni datos de pago; IDs de correlación para diagnóstico.
- Dependencias fijadas, escaneo de vulnerabilidades, SBOM y política de actualización.

## 10. Estrategia de QA

| Nivel | Qué protege | Evidencia mínima |
| --- | --- | --- |
| Unitarias | Reglas de precio, capacidad, estados y compatibilidad | Casos normales, bordes y propiedades/invariantes |
| Contrato | API, eventos y clientes generados | Validación OpenAPI y compatibilidad hacia atrás |
| Integración | DB, colas, outbox, Aureus y adaptadores | Transacciones, rollback, idempotencia y concurrencia |
| Componentes | Formularios, tablas y estados visuales | Storybook, interacción, teclado y snapshots selectivos |
| E2E | Cortes verticales críticos | Playwright con datos controlados y trazas |
| Accesibilidad | WCAG 2.2 AA | axe + revisión manual de teclado/lector |
| Seguridad | AuthZ, tenants, datos internos y supply chain | Pruebas negativas, SAST, dependencias y threat model |
| Identidad y permisos | Membresías, capacidades, alcances, ventanas, aprobaciones y proyecciones | Matriz de casos permitidos/denegados, pruebas de escalada horizontal/vertical, reloj controlado y auditoría |
| Rendimiento | Tablero del día, búsquedas y reportes | Presupuestos p95 y pruebas con volúmenes realistas |
| PWA móvil | Ejecución del chofer con señal inestable | Teléfonos/navegadores reales, instalación, reconexión, cola idempotente y consumo controlado |
| Operaciones | Planificación, asignación, estados, costos y excepciones | Simulaciones por horizonte, concurrencia, reloj controlado y cierre reconciliado |
| CRM comercial | Captura, pipeline, cotización, aprobaciones y traspaso | Escenarios B2B/B2C, versiones inmutables, permisos, SLA e idempotencia de conversión |
| Optimización | Compatibilidad y calidad de sugerencias | Casos dorados, explicación, comparación con coordinadores y cero violaciones duras |
| Geografía turística y tarifas | Lugares, hubs, esquemas, zonas, vigencias, precedencia y excepciones | Casos dorados por corredor, límites administrativos divergentes, aislamiento por operador/contrato, cambios de versión y rutas sin cobertura |
| Migración | Fidelidad a Travel Easy | Conteos, totales, fingerprints, excepciones y firma humana |
| Contabilidad | Integridad financiera | Débito=crédito, no duplicidad, cierres y reconciliación |
| Finanzas turísticas | Facturación, cobranza, proveedores, tesorería, presupuesto y fiscalidad | 22 escenarios de `docs/product/finance-operating-model.md`, segregación, conciliación por dimensión y pruebas negativas multioperador |

### Invariantes obligatorias

- Un perfil organiza la experiencia; solamente una membresía vigente con capacidad, alcance y política satisfechos autoriza la acción.
- Ningún permiso se considera aplicado solo porque la interfaz oculte un botón.
- Una identidad que pertenezca a varias organizaciones actúa bajo un contexto explícito y no hereda acceso entre ellas.
- Una agencia externa solo recibe proyecciones propias y nunca ve proveedor, costo, margen, notas internas ni datos de otra agencia.
- El plazo de edición externa no se reinicia al modificar y puede cerrarse antes por aceptación, corte operativo o restricción financiera.
- El Administrador general puede aprobar excepciones gerenciales dentro de políticas explícitas, pero administrar usuarios no permite alterar directamente pagos, reembolsos o periodos ni borrar la separación e historial de esas transacciones.
- Una oportunidad, una cotización y una reserva son registros distintos con dueños y transiciones explícitas.
- Una agencia activa con demanda definida puede abrir una oportunidad sin crear un lead artificial.
- Una cotización emitida no se sobrescribe; un cambio produce una nueva versión y solo una versión/opción puede aceptarse.
- La disponibilidad comercial no equivale a capacidad retenida salvo evidencia de un mecanismo explícito de bloqueo.
- Comercial sin tarifa autorizada abre factibilidad y no cotiza un precio inventado; Reservaciones solo puede confirmar una reserva manual con importe vacío mediante la excepción explícita y auditable de `tarifa pendiente`.
- Un área administrativa, un destino turístico, una zona tarifaria y un hub son conceptos distintos y no se sustituyen entre sí.
- Un aeropuerto, puerto o terminal no hereda automáticamente la tarifa de la zona hotelera más cercana.
- Un lugar canónico puede participar en esquemas tarifarios diferentes sin duplicarse; cada resolución ocurre dentro del operador, contrato y vigencia aplicables.
- La cercanía o pertenencia municipal nunca basta para seleccionar una tarifa de forma automática.
- Publicar una nueva zonificación o cambiar la membresía de un lugar crea una versión efectiva y no repricia silenciosamente reservas ya confirmadas.
- Toda tarifa resuelta conserva la regla, versión, origen, destino, esquema y excepciones que produjeron el importe.
- Aceptar una cotización no crea una reserva hasta que Reservaciones valide y acepte el traspaso con todos los datos mínimos.
- Reintentar un traspaso aceptado no crea otra reserva.
- Toda oportunidad abierta tiene responsable y próxima actividad o aparece como excepción.
- CRM no duplica ni modifica directamente reservas, estados operativos, crédito, pagos, facturas o reembolsos.
- Ninguna reserva existe sin titular principal y tipo de servicio definido.
- Una excursión no se guarda sin fecha, producto y al menos correo o teléfono.
- Canal comercial, vendedor, condición de cobro, pago y estados operativo/financiero permanecen separados.
- Vigencia de la reserva, estado operativo y estado financiero permanecen separados.
- Suspender afecta la reserva completa, nunca una ruta; agregar, modificar o eliminar rutas ocurre mediante edición y queda versionado.
- Suspender admite motivo opcional; cancelar exige justificación, es definitivo y no permite reactivar la misma reserva.
- Reactivar una reserva suspendida exige nuevos datos válidos y revalidación de disponibilidad, restricciones, tarifa y compatibilidad operativa.
- Una reserva suspendida o cancelada no genera nuevos candidatos facturables ni entra en consolidaciones; sus pagos, créditos, facturas y documentos existentes no se revierten automáticamente.
- Una ruta usa sus propios pasajeros sobrescritos para precio y capacidad sin alterar la cabecera.
- Las restricciones y días de disponibilidad bloquean la confirmación de excursiones incompatibles con un error localizado.
- Un proveedor interno nunca aparece en una respuesta, documento o pantalla externa.
- Un servicio privado nunca se agrupa automáticamente.
- Una misión no modifica silenciosamente la reserva comercial que originó sus servicios.
- Planificación, ejecución, riesgo y confirmación de proveedor permanecen separados.
- Ningún recurso se asigna si viola una restricción dura; un override exige permiso, motivo y auditoría.
- Una sugerencia operacional no se ejecuta automáticamente durante el MVP.
- Una excursión con transporte incluido por proveedor no recibe un chofer o vehículo propio ficticio.
- Los costos estimado, comprometido y real no se sobrescriben entre sí.
- La PWA del chofer no expone precio, margen, crédito, notas ajenas ni servicios de otros choferes.
- La ocupación y la unidad facturable pueden ser distintas.
- Una reserva/factura no se duplica ante reintentos.
- Todo asiento está balanceado.
- Factura, estado fiscal, entrega, cobro y conciliación conservan estados independientes.
- Un servicio o cargo no se factura dos veces salvo ajuste explícito y trazable.
- Un pago nunca se aplica por encima de su importe disponible; los créditos no aplicados permanecen visibles.
- Un documento emitido no se sobrescribe: la corrección crea nota o documento sucesor.
- Un costo de proveedor no se paga dos veces ni sin ejecución, tarifa y soporte validados o excepción aprobada.
- Extracto bancario y movimiento interno permanecen separados hasta una conciliación explícita.
- Presupuesto, comprometido, real y pronóstico no se sobrescriben ni se presentan como equivalentes.
- Un pronóstico de caja no genera asientos ni altera saldos contables.
- Un go-show no se factura hasta resolver comprador, tarifa y autorización.
- Un periodo cerrado rechaza movimientos ordinarios; reabrir exige permiso, motivo y auditoría.
- Los totales por agencia, reserva, servicio, ruta, excursión, zona y proveedor reconcilian con el libro general.
- Toda transición de estado conserva actor, momento, motivo y valor anterior/nuevo.
- Restaurar una versión crea una revisión nueva y no borra historial ni revierte pagos/eventos ajenos.
- Un go-show enlaza servicio, investigación y regularización.
- Fechas locales se interpretan en `America/Santo_Domingo` y los instantes se almacenan sin ambigüedad.

## 11. Validación local, despliegue y observabilidad

### Filtros locales antes de publicar

1. formato y lint;
2. análisis estático PHP y TypeScript;
3. unitarias;
4. integración con PostgreSQL/colas;
5. validación OpenAPI y migraciones;
6. build frontend/backend;
7. E2E crítico;
8. accesibilidad;
9. escaneo de dependencias, secretos y licencias;
10. artefacto/versionado reproducible.

Durante el desarrollo se ejecutan los filtros rápidos y unitarios del área
afectada antes del push. Adjuntar a la PR su evidencia y la ejecución de CI de
la revisión exacta. La regresión integral de CP3 se ejecuta en GitHub Actions
con `full=true`. Las revalidaciones por cambios, fallos y aceptación
independiente siguen siendo obligatorias. Comandos y evidencia en
`docs/development/local-validation.md`.

### Despliegue

- El desarrollo usa el entorno local reproducible documentado. GitHub conserva historial, PR y seguimiento y ejecuta CI con PostgreSQL efímero para las pruebas.
- No se selecciona un proveedor de producción durante la preconstrucción. VPS, Hostinger, Railway u otra plataforma administrada se evaluarán con criterios verificables de seguridad, persistencia, backup, costos y operación antes del despliegue.
- La transición prevista es hacia PostgreSQL administrado, incluido Supabase si supera el spike correspondiente, sin adoptar Supabase como segundo backend ni acoplar el dominio a servicios propietarios.
- Preview por cambio y staging con datos sintéticos o anonimizados se activarán cuando exista un destino aprobado.
- Migraciones expand/contract, backup/restore probado y rollback explícito preceden todo despliegue.
- Producción será gradual, con health checks y verificación posterior.

ADR-0015 registra esta estrategia local-first y deja la selección del proveedor como una decisión posterior que no bloquea la construcción local.

### Observabilidad

- Logs JSON con request/correlation ID.
- Métricas de tasa, error y duración por API/worker.
- Métricas de negocio: reservas pendientes, servicios próximos, fallos de asignación, facturas fallidas y desbalance cero.
- Trazas en límites de alto valor, con muestreo y sin PII.
- Alertas accionables con runbook y propietario.

## 12. Migración desde Travel Easy

Travel Easy se conserva como núcleo oficial durante el desarrollo. Apollo empieza leyendo y comparando; no escribiendo.

### Reglas

- No depender únicamente de IDs visibles, porque varias fuentes heredadas carecen de identificadores estables.
- Usar un fingerprint temporal compuesto por agencia, titular normalizado, cantidad, servicio, fecha/hora, vuelo y ruta, más revisión humana para colisiones.
- Preservar tipo privado/compartido, capacidad, equipaje, proximidad de vuelo, proveedor autorizado y preferencia por flota propia.
- Tratar la ausencia de contratos visibles y las inconsistencias de datos como excepciones, no como valores válidos.
- Corregir explícitamente cualquier desfase entre `America/Los_Angeles` y `America/Santo_Domingo`.
- No activar escritura hacia Travel Easy ni el cutover sin aprobación explícita.

## 13. Licencias y comercialización

- Mantener licencias y avisos de AureusERP, Atomic, Krayin y Bagisto (MIT) y de toda dependencia aprobada. No atribuir Apache-2.0 a código de Voyant que no pudo verificarse.
- Permitir dependencias LGPL-2.1/LGPL-3.0 y MPL-2.0 con revisión por paquete/archivo, cumplimiento de avisos, fuente y reemplazo/re-enlace cuando corresponda; las modificaciones copyleft conservan su licencia.
- Mantener un ledger de procedencia por archivo o componente reutilizado.
- Generar SBOM en cada release.
- Los componentes 21st.dev se aprueban individualmente; el acceso al marketplace no sustituye una licencia de código.
- GPL/AGPL/SSPL/BSL y licencias ausentes o desconocidas quedan bloqueadas para incorporación por defecto. ERPNext permanece como referencia. Odoo también permanece como referencia arquitectónica: aceptar LGPL no autoriza automáticamente su núcleo ni add-ons de licencia variable.
- Mantener Apollo propietario, con repositorio privado y licencias comerciales de uso conforme a ADR-0013.
- Separar comercialmente los asientos internos de los accesos de agencias, choferes y proveedores; una cuenta B2B externa no consume por defecto el mismo cupo que un empleado del operador.
- Versionar entitlements por plan sin usar la licencia como sustituto de autorización: perder un entitlement bloquea la función de forma controlada, pero no borra usuarios, membresías, historial ni datos.

Este apartado es una política técnica de cumplimiento, no asesoría legal. Antes de comercializar, un profesional debe revisar la distribución y los avisos de terceros.

## 14. Riesgos principales

| Riesgo | Mitigación |
| --- | --- |
| Aureus no soporta extensión limpia en un área crítica | Spike temprano, capa anticorrupción y ADR; parche de núcleo solo como excepción mantenible |
| Duplicar capacidades entre Aureus, Atomic y Bagisto | Un sistema de registro por entidad y APIs claras; no ejecutar varios backends maestros; Voyant permanece excluido |
| Licencias incompatibles | Allowlist, ledger, SBOM y revisión antes de incorporar código |
| Contabilidad dominicana incompleta | Validación con contador/DGII, pruebas de invariantes y módulo local separado |
| Segundo libro o divergencia entre finanzas turísticas y contabilidad | AureusERP como único ledger; Apollo emite comandos idempotentes y consume proyecciones/eventos, no replica asientos |
| Facturación o pago duplicado por reintentos/integraciones | Claves idempotentes por cargo/documento, correlación externa, restricciones únicas y pruebas de concurrencia |
| Pronóstico confundido con efectivo o presupuesto disponible | Vistas y estados separados para posición, flujo contable, presupuesto, comprometido y pronóstico |
| Falta de segregación en un equipo pequeño | Capacidades separadas, doble control por umbral, suplencias temporales y auditoría completa |
| Explosión de roles y configuraciones imposibles de auditar | Perfiles predefinidos, paquetes versionados, políticas de negocio acotadas y permisos directos por usuario solo como excepción temporal |
| Administrador o soporte con privilegios permanentes excesivos | Separar administración, autoridad transaccional y soporte just-in-time; impedir autoelevación y auditar sesiones privilegiadas |
| Agencia modifica una reserva cuando ya afecta despacho o facturación | Plazo calculado por el primer bloqueo aplicable, revalidación de cambios materiales y solicitud de cambio posterior |
| Reserva suspendida sigue en despacho o entra en facturación | Vigencia independiente, proyecciones/eventos auditados, exclusión previa de candidatos y pruebas E2E calendario → Operaciones → Finanzas |
| Suspensión o cancelación borra efectos financieros existentes | No revertir automáticamente pagos, créditos, facturas ni anticipos; crear una excepción para resolución autorizada de Contabilidad |
| Licenciamiento desalienta el portal B2B | Entitlements diferenciados para empleados, agencias, choferes y proveedores; no usar una bolsa indiscriminada de usuarios |
| Fuga de proveedor o datos entre tenants | DTOs externos separados, pruebas negativas y despliegue aislado inicial |
| Reglas operativas implícitas | Talleres con coordinadores y escenarios reales antes de automatizar agrupación |
| Confundir geografía administrativa, destino turístico y zona tarifaria | Entidades separadas, catálogo canónico, esquemas por operador/contrato, precedencia explícita y casos dorados por corredor |
| Explosión de microzonas o tarifas duplicadas | Promover una subzona solo con evidencia de diferencia operativa/comercial; usar alias, herencia controlada, análisis de cobertura y revisión periódica |
| Cambio de zona repricia reservas históricas o deja rutas sin cobertura | Versiones con vigencia, snapshot de la resolución confirmada, simulación de impacto y bloqueo de publicación hasta resolver excepciones críticas |
| Optimización técnicamente válida pero operacionalmente mala | Restricciones duras, explicación, aprobación humana y comparación con decisiones reales |
| PWA insuficiente para GPS continuo con el teléfono bloqueado | No prometerlo en el MVP; medir la necesidad y evaluar solución híbrida/nativa mediante ADR posterior |
| Eventos móviles duplicados o fuera de orden | Claves de idempotencia, secuencia válida, cola local limitada y reconciliación visible |
| Migración con duplicados/horarios incorrectos | Fingerprints, zona horaria explícita, dry runs y reconciliación |
| Frontend difícil de reemplazar | API contractual, tipos generados, design system propio y ausencia de acceso directo a DB |
| Cotización confundida con reserva o capacidad confirmada | Estados separados, disponibilidad explícita, checklist y aceptación de Reservaciones antes de convertir |
| CRM duplicando partes o datos financieros | Maestro canónico de Partes y proyecciones autorizadas de solo lectura desde Finanzas/Reservaciones/Operaciones |
| Pipeline abandonado sin seguimiento | Responsable y próxima actividad obligatorios, SLA, cobertura de ausencias y cola `Mi trabajo` |
| Exceso de alcance | Cortes verticales, entregas pequeñas y gates de aceptación por fase |

## 15. Uso de skills durante el ciclo

Las skills disponibles se aplicarán por gate, no todas simultáneamente a cada cambio:

- **Planificación y documentación:** `planning-and-task-breakdown`, `documentation-and-adrs`, `context-engineering`, `find-skills`.
- **Arquitectura y contratos:** `api-and-interface-design`, `source-driven-development`, `constraint-driven-development`, `provider-integration`.
- **Frontend y diseño:** `frontend-ui-engineering`, `accessibility-compliance`, `design-taste-frontend`, `pick-ui-library`, `redesign-existing-projects` cuando haya una UI existente.
- **Implementación:** `incremental-implementation`, `code-simplification`, `git-workflow-and-versioning`.
- **Calidad y pruebas:** `code-review-and-quality`, `browser-testing-with-devtools`, `performance-optimization`.
- **Seguridad:** `security-and-hardening`, `find-security-vulnerabilities-in-code`, `application-security-testing`, `api-security-testing`, `owasp-top-10-testing`.
- **Entrega:** `ci-cd-and-automation`, `observability-and-instrumentation`, `shipping-and-launch`.

Antes de cada fase se revisará si existe una skill especializada adicional. No se instalarán skills externas ni se ejecutarán herramientas ofensivas sin revisar primero su necesidad, procedencia y alcance.

## 16. Definition of Done por incremento

Un incremento se considera terminado cuando:

- cumple criterios funcionales y de permisos;
- demuestra en backend casos positivos y negativos de membresía, alcance, estado/tiempo, campos y aprobación; la visibilidad del frontend no cuenta como evidencia suficiente;
- no rompe contratos publicados;
- incluye migración reversible si cambia datos;
- tiene pruebas unitarias/integración y E2E cuando sea crítico;
- pasa accesibilidad y revisión visual del flujo afectado;
- pasa seguridad, licencias y dependencias;
- emite logs/métricas suficientes sin PII;
- actualiza ADR, API y documentación de operador cuando corresponde;
- puede demostrarse con evidencia reproducible en staging.

## 17. Decisiones y preguntas pendientes

Las decisiones P0 están aprobadas y registradas en `docs/product/decision-questions.md` y ADR-0011 a ADR-0013. Las P1 se resuelven justo antes del corte vertical que las necesita; las P2 esperan a la productización. Ninguna pregunta P1 o P2 autoriza introducir comportamiento especulativo.

## 18. Seguimiento de ejecución

GitHub Issues es la fuente de estado diario. Cada tarea `APOLLO-*` tiene un issue único y un milestone de entrega; `tasks/github-tracker.json` conserva la correspondencia. Este plan mantiene arquitectura, orden y riesgos, mientras `tasks/todo.md` conserva aceptación, verificación y dependencias. Ramas, commits y pull requests deben referenciar el issue activo. No se asignan fechas objetivo sin aprobación del propietario.

M1 conserva las issues #9–#14 y M2 puede comenzar sin esperar CP3. El cuerpo de cada
issue mantiene base integrada, siguiente acción, dependencia real y evidencia de
cierre. Las reservas de archivos se limitan al incremento; los archivos compartidos
se integran secuencialmente. Una PR por flujo coherente, sin dividirlo por clase o
capa ni abrir issues duplicados para pruebas y correcciones del mismo entregable.

## 19. Referencias actuales

- Modelo financiero aprobado: `docs/product/finance-operating-model.md`
- AureusERP: https://github.com/aureuserp/aureuserp
- Atomic CRM: https://github.com/marmelab/atomic-crm
- Arquitectura Atomic: https://marmelab.com/atomic-crm/doc/developers/architecture-choices/
- Atomic CRM API y personalización: https://marmelab.com/atomic-crm/doc/developers/atomic-crm-api/ y https://marmelab.com/atomic-crm/doc/developers/customizing/
- ADR-0010 documenta por qué Voyant fue excluido del MVP y qué evidencia exigiría reconsiderarlo.
- Krayin: https://github.com/krayin/laravel-crm
- Bagisto: https://github.com/bagisto/bagisto
- Bagisto layouts: https://devdocs.bagisto.com/theme-development/understanding-layouts.html
- ERPNext views: https://docs.frappe.io/erpnext/project-views
- ERPNext Accounting: https://docs.frappe.io/erpnext/accounting-introduction
- ERPNext Budget: https://docs.frappe.io/erpnext/budget
- Odoo CRM: https://www.odoo.com/app/crm-features
- Odoo invoice follow-up: https://www.odoo.com/documentation/19.0/applications/finance/accounting/payments/follow_up.html
- Odoo bank reconciliation: https://www.odoo.com/documentation/19.0/applications/finance/accounting/bank/reconciliation.html
- Frappe HR Payroll Entry: https://docs.frappe.io/hr/payroll-entry
- DGII, documentación e-CF: https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Paginas/documentacionSobreE-CF.aspx
- Frappe CRM: https://docs.frappe.io/crm/deal
- Rezdy Marketplace para agentes: https://support.rezdy.com/hc/en-us/articles/19867796105756-Marketplace-Set-Up-4-How-To-Find-and-Add-Agents
- 21st.dev: https://21st.dev/
- Términos de 21st.dev: https://docs.21st.dev/terms
- Optibus Operations: https://optibus.com/product/operations/
- Optibus Control: https://optibus.com/product/control-monitoring/
- Limo Anywhere DriverAnywhere: https://support.limoanywhere.com/support/solutions/articles/69000882745-how-to-use-driveranywhere-4-0
- Onfleet Task Status: https://support.onfleet.com/hc/en-us/articles/20509786766228-Task-Status
- Google Route Optimization: https://developers.google.com/maps/documentation/route-optimization/overview
- Oracle Transportation Management, Shipment Execution: https://docs.oracle.com/en/cloud/saas/transportation/25c/otmol/configuration/setting_up_otm/shipment_execution.htm
