# Checklist ejecutable de Apollo

Estado: desarrollo local autorizado e iniciado con APOLLO-011; los módulos de negocio todavía no se han iniciado. Este archivo conserva las entregas verificables del plan.

Seguimiento: GitHub Issues es la fuente de verdad del estado de ejecución. Este archivo conserva la especificación detallada de cada tarea; `tasks/github-tracker.json` mantiene el mapeo verificable entre IDs, milestones e issues.

## Gate P0 — Decisiones del producto

### APOLLO-001 — Resolver decisiones bloqueantes

- Descripción: responder y registrar las preguntas P0 de `docs/product/decision-questions.md`.
- Aceptación: existe una respuesta aprobada para alcance MVP, tenant, contabilidad, roles, canales, idioma, moneda y despliegue.
- Verificación: ADRs actualizados y sin decisiones P0 abiertas.
- Dependencias: ninguna.
- Estado: completada el 2026-10-02 mediante ADR-0011 y ADR-0012.

### APOLLO-002 — Fijar política comercial y de licencias

- Descripción: decidir el modelo de distribución de Apollo y la allowlist de licencias.
- Aceptación: política revisada que define Apollo propietario/source-available/open-core/open-source, avisos requeridos y dependencias prohibidas.
- Verificación: revisión de `THIRD_PARTY_NOTICES` y ejemplo de ledger de procedencia.
- Dependencias: APOLLO-001.
- Estado: completada el 2026-10-02 mediante ADR-0013.

## Fase 0 — Fundamentos y spikes

### APOLLO-010 — Inicializar repositorio y gobernanza

- Estado: completada el 2026-10-06. Git local/remoto privado, CODEOWNERS, plantillas, PR/CI y clon limpio verificados entonces. Desde ADR-0023 (2026-10-29), `main` conserva el ruleset 24605906, PR, conversaciones resueltas y prohibición de borrado/force-push, sin checks de Actions. Evidencia histórica de M0 en `docs/project/m0-verification-2026-10-06.md` e issue #3; validación actual local antes del push.
- Descripción: crear Git, rama principal protegible, convenciones de commit, CODEOWNERS y plantillas.
- Aceptación histórica de M0: clon limpio reproducible y PR de ejemplo con CI mínima. La política vigente de publicación y pruebas locales se define en ADR-0023.
- Verificación: comandos de instalación documentados y working tree limpio.
- Dependencias: APOLLO-001.

### APOLLO-011 — Auditar AureusERP

- Estado: completada el 2026-10-05; PR #66 integrado y verificación completa de `main` tras la corrección de readiness #70. Matriz en `docs/audits/aureus-adoption.md`, ADR-0017 y evidencia de cierre en issue #4. No certifica aislamiento turístico, producción ni cumplimiento fiscal.
- Descripción: fijar commit y evaluar instalación, plugins, permisos, multiempresa, contabilidad, PostgreSQL y pruebas.
- Aceptación: matriz pass/fail con evidencia y lista concreta de extension points.
- Verificación: instancia desechable, pruebas de humo y ADR de ratificación/cambio.
- Dependencias: APOLLO-010.

### APOLLO-012 — Auditar Atomic CRM y frontend desacoplado

- Estado: completada el 2026-10-05; PR #67 integrado, incluidos los ajustes #68, con tipos/build/componentes y recorrido HTTP/navegador verificados en `main`. Véanse `docs/audits/atomic-frontend.md`, `docs/development/persistent-laboratory.md` e issue #5. Es un laboratorio sintético, no el catálogo turístico.
- Descripción: inventariar componentes MIT reutilizables, adaptar un recurso de prueba al API Apollo y desactivar telemetría.
- Aceptación: React lista/crea/edita el recurso sin acceder a la base de datos.
- Verificación: test de contrato, test componente y tráfico de red sin telemetría externa.
- Dependencias: APOLLO-010, APOLLO-011.

### APOLLO-013 — Cerrar evaluación de Voyant

- Estado: completado el 2026-10-02 mediante ADR-0010; resultado `descartar como dependencia del MVP`.
- Descripción: verificar disponibilidad, revisión inmutable y licencia antes de considerar cualquier reutilización.
- Aceptación: Voyant no aparece en el grafo de dependencias ni como fuente de código del MVP; una reconsideración exige un snapshot legalmente obtenido y un nuevo spike.
- Verificación: búsqueda de manifiestos/importaciones y revisión de ADR-0010.
- Dependencias: APOLLO-010.

### APOLLO-014 — Probar límites de arquitectura

- Estado: completada el 2026-10-05 e integrada mediante PR #67/#68; arquitectura, contrato, PostgreSQL, outbox y navegador verificados en `main`. Sin módulos de negocio. Evidencia en issue #7; ejecución y límites en `docs/development/persistent-laboratory.md`.
- Descripción: crear un vertical técnico mínimo React → OpenAPI → caso de uso → repositorio → evento/outbox.
- Aceptación: se puede sustituir el frontend sin modificar el caso de uso y sustituir la persistencia con test doble.
- Verificación: pruebas de contrato, integración y arquitectura.
- Dependencias: APOLLO-011, APOLLO-012.

### APOLLO-015 — Inventario legal y SBOM inicial

- Estado: completado el 2026-10-05 mediante PR #69; issue #8 cerrado. ADR-0018 excluye temporalmente `aureuserp/nativephp-remote`, `nativephp/mobile` y Barcode del MVP. El inventario de 577 componentes, SBOM, fuentes, pruebas legales, calidad, auditoría e integración quedaron verificados.
- Descripción: registrar licencias directas/transitivas, procedencia y obligaciones.
- Aceptación: SBOM y ledger permiten MIT/Apache/BSD/ISC y LGPL/MPL controladas; detectan GPL/AGPL/SSPL/BSL/licencia ausente y bloquean la validación local según política.
- Verificación: dependencia bloqueada de prueba, clasificación LGPL/MPL y avisos/fuente requeridos conservados.
- Dependencias: APOLLO-002, APOLLO-011, APOLLO-012, APOLLO-013.

## Fase 1 — Plataforma

Reorganización aprobada el 2026-10-23: [plan de cierre de M1](../docs/project/m1-delivery-plan.md).
Se conservan las seis issues y sus criterios; GitHub muestra su avance. Frente A:
#9; frente B: #12/#10; frente C: #11/#13/#14. CP1 consolida cambios, CP2 acepta cada
entregable y CP3 verifica el candidato completo. No crear subtareas remotas por
cada clase/prueba ni repetir implementación ya integrada.

Ajuste 2026-12-16 (ADR-0029/0030), precisión 2026-12-17 (S1) y precisión 2026-12-24 (S3): M1 se cierra con criterios reducidos y forma la
plataforma mínima del Tramo 1. Con `docs/audits/keycloak-spike-2026-12.md` y el descarte posterior de Krayin (`docs/audits/krayin-spike-2026-12.md`, `#184`), Keycloak queda aplazado hasta abrir portales externos: #9 conserva `modules/Apollo/Identity` (incluido el perfil Ventas) en el Tramo 1 y deja de esperar a APOLLO-026 (lo pendiente sigue detenido), #10 se
limita a respaldos, #11 y #13 se conservan, #12 se limita a tokens y componentes
mínimos y #14 pasa a Sentry y monitor externo (APOLLO-027). Un solo cierre
integral (CP3) con evidencia en la PR.

### APOLLO-020 — Identidad, roles y permisos

- Estado: completada el 2027-01-01 con aprobación del propietario, con el alcance reducido de ADR-0030. Keycloak sigue aplazado hasta abrir portales externos.
- Alcance vigente (ADR-0029/0030 y precisiones 2026-12-17 / 2026-12-24): tras el spike S1 (`docs/audits/keycloak-spike-2026-12.md`) y el descarte de Krayin en S3 (`#184`), se aplaza Keycloak hasta abrir portales externos; `modules/Apollo/Identity` (incluido el perfil `Ventas`) se conserva en el Tramo 1 y #9 deja de esperar a APOLLO-026 (#182). El Tramo 1 consume el contrato de identidad existente.
- Estado de cierre (frente A, auditoría CP2 del 2026-12-02): integrados #126 (pantalla MFA administrativa), #123 (autoridad OS, observación del lector Unix resuelta), #132 (ejecutor y entrega privada del rescate del propietario), #129 (mantenimiento acotado de desafíos MFA), #131 (matriz de autorización con negativos API/navegador de los perfiles) y #133 (soporte técnico temporal). La segregación financiera se verifica con capacidades y casos sintéticos, sin construir el módulo financiero antes de M2/M6. La auditoría no halló brechas funcionales ni de pruebas. El propietario cerró #9 el 2027-01-01 sin la aceptación conjunta humana prevista (lector de pantalla, apariencia y rescate en Windows real).
- Recuperación personal: ADR-0021, inscripción #116/#118/#119, dominio/persistencia #120, registro #121, lector Windows #122, autoridad #123, interfaz #126 y ejecutor #132 integrados. El mantenimiento (#129) resolvió el bloqueo previo a timeout y la espera acotada de pruebas; tres seguimientos no bloqueantes se registran para #10/#13.
- Criterio de cierre original, dispensado por el propietario el 2027-01-01: un único recorrido de administración, recuperación completa y autorización aceptado.
- Historial de incrementos: directorio/historial integrados mediante PR #79; motor de alta canónica y bootstrap local integrado mediante PR #80 e invitación HTTP mediante PR #81 (`docs/development/user-onboarding.md`). Consulta de eventos de seguridad integrada mediante PR #82. Interfaces administrativas, de enrolamiento MFA y de recuperación de contraseña integradas mediante PR #98/#101/#103; no cierran la aceptación conjunta. Historial: soporte temporal, recuperación de todos los factores y segregación financiera estaban pendientes en ese punto y se integraron después (PR #126, #131, #132 y #133). Las seis áreas de M1 conservan sus criterios completos.
- Historial: iniciada el 2026-10-05. Matriz/membresías y proyecciones integradas; sesiones mediante PR #74, enrolamiento backend mediante PR #75, recuperación de contraseña mediante PR #76, administración backend mediante PR #77, directorio/historial mediante PR #79 y motor de alta/bootstrap mediante PR #80. Los tramos posteriores (#116-#133) se rastrean en issue #9; ver `docs/development/identity-foundation.md`, `docs/development/session-authentication.md`, `docs/development/password-recovery.md`, `docs/development/membership-administration.md`, `docs/development/membership-queries.md` y `docs/development/user-onboarding.md`.
- Interfaz local de contexto: una membresía activa, navegación por capacidades sin unión de permisos, revalidación por área y revocación con navegador real (`docs/development/session-access-ui.md`). En ese incremento la aceptación integral API/UI quedaba pendiente, junto con soporte temporal y recuperación de todos los factores (integrados mediante PR #126, #131, #132 y #133); no se debe repetir la entrega de las pantallas ya integradas mediante PR #98/#101/#103.
- Descripción: definir usuarios, roles, permisos por recurso/acción y segregación financiera.
- Aceptación: matriz autorizada y pruebas negativas para operador, ventas, reservas, contabilidad y administración.
- Verificación: API y UI niegan acciones no autorizadas aunque se invoquen directamente.
- Dependencias: APOLLO-014.

### APOLLO-021 — Límite de operador/tenant

- Alcance vigente (ADR-0029/0030): limitada a respaldos cifrados con restic o pgBackRest hacia Cloudflare R2, clave fuera del VPS y restauración comprobada (depende de APOLLO-027). Se descarta el formato propio con cifrado a mano. Aislamiento y despliegue multioperador (ADR-0027) quedan en espera hasta M10 (APOLLO-111); el código integrado se conserva y el operador único se fija con `APOLLO_OPERATOR_ID`.
- Secuencia de cierre (frente B): preparar ya fixtures por operador y backup/restore con runtime/binding existentes; completar después la matriz de todas las rutas finales y revisión adversarial. Los recursos de prueba son propios, no `.env.testing` compartido.
- Incrementos: PR #88 integra el descriptor/layout read-only. El consumidor CLI conecta ese contrato con el arranque Laravel y las cachés/entornos dedicados (`docs/development/dedicated-runtime-bootstrap.md`). No activa operadores ni certifica binding, roles PG/OS, aislamiento completo, colas o backup/restore; APOLLO-021 y M1 siguen abiertos.
- Incremento de binding: verificación persistente de operador/instalación/base sobre el PDO real y rol restringido, con aprovisionamiento explícito y pruebas sintéticas (`docs/development/database-binding.md`). No sustituye la suite completa API/colas/OS, backup/restore ni revisión final; issue #10 conserva sus criterios y sigue abierto.
- Descripción: implementar la estrategia de aislamiento aprobada sin supuestos específicos de Alcega.
- Aceptación: un operador no puede consultar, inferir ni modificar datos de otro.
- Verificación: suite automática de aislamiento, backup/restore y revisión de seguridad.
- Dependencias de preparación: contratos de instalación/binding y lifecycle integrados. Dependencia de aceptación: rutas y permisos finales de APOLLO-020, más APOLLO-024; no esperar el cierre total de #9 para preparar pruebas y backup/restore.

### APOLLO-022 — Contrato API v1

- Estado de cierre (frente C, auditoría CP2 del 2026-12-02): las 27 operaciones registradas en Laravel (10 de sesión y 17 de identidad) coinciden exactamente con el OpenAPI v1 (10 de sesión, 6 de soporte temporal y 11 de identidad), sin rutas sin contrato ni contratos sin ruta; la prueba `tests/contracts/platform-inventory.test.mjs` y el paso de CI «Match platform contract to actual Laravel routes» lo comprueban. Evidencia de CI: run 46970928517 sobre el árbol idéntico al de `main` f2e2fca (7 jobs verdes, incluido `ci-required`): rutas = contrato (27/27), conformidad positiva y negativa por operación, cliente generado, documentación navegable y compatibilidad con la base protegida (`ci.yml` 167-172 y 295-297). Criterios de #11 aceptados en CP2 con esa evidencia; pendiente de CP2 solo la revisión manual de `/api-docs/index.html` con lector de pantalla. CP3 solo revalida el candidato combinado.
- Incremento integrado: PR #83 incorporó el contrato inicial de 17 operaciones; las rutas de soporte y recuperación de APOLLO-020 (PR #126, #132 y #133) ampliaron el mismo contrato hasta 27, con cliente TypeScript, errores seguros, historial UTC, documentación navegable y CI de conformidad/compatibilidad. Issue #11 queda aceptado en CP2 (salvo la revisión manual indicada); no cierra M1.
- Descripción: definir OpenAPI, autenticación, errores, paginación, filtros, concurrencia e idempotencia.
- Aceptación: clientes TypeScript generados y compatibilidad validada localmente antes del push, con evidencia de la revisión exacta.
- Verificación: contract tests positivos/negativos y documentación navegable.
- Dependencias de preparación: APOLLO-014 y contratos publicados. Dependencia de aceptación: inventario final de APOLLO-020; no bloquear inventario/documentación de las rutas existentes por todo #9.

### APOLLO-023 — Design system neutral

- Estado: completada el 2027-01-01 con aprobación del propietario, con el alcance reducido de ADR-0030.
- Alcance vigente (ADR-0029/0030): limitada a tokens y componentes mínimos. Las pantallas nuevas adoptan TanStack Router, TanStack Query, React Hook Form y Radix o shadcn, con revisión de licencia y SBOM; las pantallas de identidad existentes no se migran.
- Estado operativo (frente B): listo para preparar tokens, primitives, historias y pruebas propias sobre el frontend existente. No depende del cierre de APOLLO-020; las pantallas de Identidad se incluyen en la validación final de accesibilidad/tema.
- Coordinación: trabajar en componentes, estilos/tokens e historias; el coordinador integra shell, manifiestos y build compartidos. No reservar todo `apps/backoffice` para Identidad o Diseño.
- Descripción: crear tokens, tipografía provisional, iconos, primitives y estados de interacción.
- Aceptación: tema completo intercambiable sin modificar pantallas de dominio.
- Verificación: Storybook, contraste AA, teclado, modos responsive y auditoría de cada componente 21st.
- Dependencias: APOLLO-012, APOLLO-015.

### APOLLO-024 — Validación local y entornos

- Estado: completada el 2027-01-01 con aprobación del propietario, con el alcance reducido de ADR-0030.
- Estado operativo (frente C): lifecycle #106 y supervisión posterior integrados y verificados como componentes. Revisar diferencias de aceptación y compatibilidad del nuevo mantenimiento; no reconstruir despliegue, migraciones o rollback existentes.
- Cierre: demostrar todos los filtros locales aplicables del candidato final y el despliegue/rollback completos. ADR-0023 retira Actions y sus checks remotos; no reduce pruebas ni aceptación funcional de M1.
- Descripción: mantener checks, builds, migraciones y despliegues reproducibles en el entorno local; preview/staging conserva su alcance aprobado.
- Aceptación: publicar después de pasar los filtros locales, revisar evidencia antes del merge y conservar rollback documentado.
- Verificación: ejecución local controlada de filtros, integración, despliegue y rollback con revisión/entorno/resultados registrados.
- Dependencias: APOLLO-010, APOLLO-015.

### APOLLO-025 — Observabilidad base

- Alcance vigente (ADR-0029/0030): reemplazada por Sentry con filtrado de datos personales y un monitor externo de disponibilidad (depende de APOLLO-027). No se construye el almacén de métricas RED propio; lo integrado no se reconstruye ni se borra.
- Estado operativo (frente C): adaptadores #87, observabilidad #105 y supervisión/incidente/recuperación #115/#117 integrados, con hojas verificadas. La auditoría CP2 (2026-12-02) confirmó correlación, RED, health privado, retención, runbook, incidente y recuperación simulados con pruebas en CI; los criterios de #14 quedan aceptados en CP2 con evidencia de CI (run 46970928517, árbol de `main` f2e2fca; `ci.yml` pasos `verify-observability` unit/quality/timeouts/integration/timeout-worker y `dedicated`): incidente API/cola con traza y sin PII, alerta `incident` con `runbook: apollo-red` y `severity: page`, recuperación supervisada tras tráfico nuevo (incluidas fallas SMTP y de login de BD), privacidad y retirada de procesos (`tests/observability/dedicated.mjs`, `dedicated-cleanup.test.mjs`). Sin criterios pendientes en CP2; CP3 solo revalida el candidato combinado. Las 10 operaciones posteriores (soporte, recuperación MFA) se contabilizan en la etiqueta finita `other` de RED; una etiqueta por operación es mejora opcional, no requisito. No volver a implementar correlación, RED o health existentes.
- Cierre: incidente API/cola, alerta y recuperación reales sobre la combinación final, con privacidad y retirada de procesos comprobadas. No depende del cierre de todas las pantallas de Identidad para preparar su aceptación.
- Descripción: logs estructurados, correlación, métricas RED, health checks y runbooks iniciales.
- Aceptación: un error atravesando API/cola puede rastrearse sin exponer PII.
- Verificación: incidente simulado y alerta accionable.
- Dependencias: APOLLO-014, APOLLO-024.

### APOLLO-026 — Spike Keycloak con Laravel y AureusERP

- Estado (2026-12-17 / 2026-12-24): spike completado en `docs/audits/keycloak-spike-2026-12.md`. El propietario decidió aplazar Keycloak y conservar `modules/Apollo/Identity` en el Tramo 1; #9 deja de esperar este spike. Tras descartar Krayin en APOLLO-068 (`#184`, 2026-12-24), Keycloak solo se reevaluará al abrir portales externos.
- Descripción: probar Keycloak autoalojado con login OIDC enlazado al usuario canónico de AureusERP, sin modificar el núcleo, y decidir qué sobrevive de `modules/Apollo/Identity` (spike S1 del traspaso).
- Aceptación: nota en `docs/audits/` con lo que se elimina, adapta o conserva de Identity; el modelo de membresía, capacidades, alcance y políticas contextuales se conserva; ADR si cambia la arquitectura.
- Verificación: prueba local desechable con login, MFA, revocación de sesión y una ruta protegida por capacidad, sin datos reales ni secretos.
- Dependencias: ninguna. Completado; #9 deja de esperarlo y APOLLO-068 ya cerró descartando Krayin.

### APOLLO-027 — Spike R2 y Sentry en capa gratuita

- Descripción: confirmar límites vigentes de las capas gratuitas de Cloudflare R2 y Sentry, retención y filtrado de datos personales; elegir el monitor externo de disponibilidad (spike S2).
- Aceptación: nota en `docs/audits/` con fuentes oficiales fechadas; respaldo cifrado con restic o pgBackRest y clave fuera del VPS; evento de Sentry sin PII visible.
- Verificación: evento sintético filtrado y restauración en destino vacío con datos sintéticos; sin gasto.
- Dependencias: ninguna. Redefine el cierre de APOLLO-021 y APOLLO-025.

## Checkpoint de salida M1

CP1 y CP2 se rastrean dentro de #9–#14. El milestone solo se cierra tras CP3:
seis entregables aceptados en código integrado, contratos y documentación vigentes,
revisión y regresión completa del candidato. Ningún requisito de MFA, aislamiento,
accesibilidad, rollback o privacidad se difiere por esta reorganización.

## Fase 2 — Llegada vertical

M2 puede comenzar sin esperar CP3 ni el cierre verificado de M1, según ADR-0030.

### APOLLO-030 — Datos maestros mínimos

- Descripción: zonas, aeropuertos, hoteles, agencias/clientes y proveedores con visibilidad separada.
- Aceptación: CRUD autorizado, importación básica, deduplicación y auditoría.
- Verificación: tests unitarios/integración, accesibilidad y aislamiento.
- Dependencias: APOLLO-022, APOLLO-023.

### APOLLO-031 — Reserva de llegada

- Estado: completada el 2027-01-01 con aprobación del propietario.
- Descripción: crear/editar una llegada con titular obligatorio, canal/vendedor, contacto opcional en traslados, pasajeros, ruta, modalidad y notas separadas. «Precio» se limita a una tarifa autorizada mínima `hub → zona` o a `tarifa pendiente`.
- Aceptación: código automático, API idempotente, referencia de agencia condicional y proveedor/notas internas ocultos externamente.
- Verificación: E2E B2B/B2C, validación sin titular, reintentos, concurrencia y voucher externo (proyección sin proveedor ni notas internas; el PDF corresponde a APOLLO-047).
- Dependencias: APOLLO-030.

### APOLLO-032 — Operación de llegada

- Estado: completada el 2027-01-01 con aprobación del propietario.
- Descripción: establecer el corte mínimo reutilizable de servicio operativo → misión/paradas → asignación/eventos para mostrar, resaltar lo sin asignar o próximo en la vista diaria, asignar y completar una llegada.
- Aceptación: la ruta y el servicio permanecen enlazados sin duplicarse; las transiciones son autorizadas y aparecen en bitácora/vista diaria.
- Verificación: E2E con consola/red limpias, contrato de eventos y prueba de zona horaria.
- Dependencias: APOLLO-031.

### APOLLO-033 — Documento financiero mínimo

- Alcance vigente (ADR-0029/0030): pasa al Tramo 2 (finanzas básicas). Solo registro de pagos recibidos por transferencia, efectivo o terminal, sin pasarela.
- Descripción: registrar condición de cobro y pagos, y convertir la reserva en factura/costo sin duplicidad.
- Aceptación: pagado se deriva del total aplicado; crédito y gratuidad quedan explícitos; Reservaciones no puede reembolsar.
- Verificación: asiento balanceado, idempotencia, conciliación y pruebas negativas de permisos.
- Dependencias: APOLLO-031, APOLLO-032.

## Fase 3 — Catálogo, tarifas y reservaciones

### APOLLO-040 — Catálogo geográfico completo

- Descripción: puertos, alojamientos y puntos de interés con recargos y reglas.
- Aceptación: cargos vigentes y explicables dentro del desglose de precio.
- Verificación: tabla de casos y pruebas de bordes.
- Dependencias: APOLLO-030.

### APOLLO-041 — Contratos y tarifas de proveedores

- Descripción: modelar contrato, vigencia, moneda, servicio, costo, capacidad y autorización.
- Aceptación: no se asigna un proveedor fuera de contrato salvo excepción autorizada/auditada.
- Verificación: tests de vigencia, solapamiento y permiso.
- Dependencias: APOLLO-030, APOLLO-040.

### APOLLO-042 — Todos los transfers

- Estado: completada el 2027-01-01 con aprobación del propietario.
- Descripción: llegada, salida, interhotel/local e interpuerto con múltiples rutas no contiguas y clasificación automática; las rutas se administran dentro de `Editar reserva`.
- Aceptación: cada tramo hereda o sobrescribe encargado/pasajeros explícitamente y produce precio, operación y documentos correctos; agregar, modificar o eliminar queda versionado y ninguna ruta tiene suspensión individual.
- Verificación: matriz E2E de tipos de punto, `A → B` más `C → D`, overrides, edición de rutas y persistencia del historial.
- Dependencias: APOLLO-031, APOLLO-040, APOLLO-041.

### APOLLO-043 — Excursiones y horarios

- Descripción: reserva con titular/contacto obligatorios, excursión, fecha, disponibilidad, restricciones, turno, pickup y overrides protegidos.
- Aceptación: se bloquean días/pasajeros incompatibles; horario y lugar se precargan y solo cambian tras activación explícita.
- Verificación: unitarias, integración y E2E de día no disponible, niños prohibidos y cambio de proveedor/pickup.
- Dependencias: APOLLO-040, APOLLO-041.
- Estado: completada el 2026-12-24 con aprobación del propietario; PR #214 y #220. Bloqueo por día, niños e infantes, recogida precargada y cambio explícito cubiertos en CI.

### APOLLO-044 — Motor de precios

- Descripción: reglas por comprador, modalidad, ruta, fecha, persona/edad, grupo, unidad, vehículo/buggy, recargo, descuento e impuesto.
- Aceptación: privado solo ofrece tarifas privadas; overrides por ruta afectan solo esa ruta; precio reproducible y explicable.
- Verificación: casos dorados B2B/B2C, propiedades, vigencias, ausencia de tarifa e invariantes monetarias.
- Dependencias: APOLLO-041, APOLLO-043.

### APOLLO-045 — Calendario y búsqueda de reservaciones

- Descripción: vista inicial de calendario, expansión diaria y buscador con selector de criterio.
- Aceptación: muestra código, titular, hora, servicio/ruta, modalidad y estados; busca por código, titular, puntos, agencia, ticket y vendedor.
- Verificación: E2E de filtros, navegación por teclado, responsive y volumen realista.
- Dependencias: APOLLO-042, APOLLO-043, APOLLO-044.

### APOLLO-046 — Detalle, historial y restauración segura

- Descripción: modal pseudo-voucher, diff campo a campo, vigencia activa/suspendida/cancelada y restauración como nueva revisión.
- Aceptación: el calendario ofrece suspender la reserva completa con motivo opcional; reactivar exige edición y revalidación; cancelar exige justificación, es definitivo y no permite reactivar; rollback no revierte pagos, facturas ni estados de otros módulos.
- Verificación: E2E de edición de rutas, suspensión, bandeja de reprogramación, reactivación, cancelación definitiva y restauración; auditoría inmutable y pruebas negativas de permisos/estados.
- Dependencias: APOLLO-031, APOLLO-045.
- Estado: completada el 2026-12-24 con aprobación del propietario; PR #222, #223 y #228. Suspender, reactivar, cancelar y restaurar como revisión nueva cubiertos en CI.

### APOLLO-047 — Voucher y notas permanentes

- Descripción: generar PDF basado en una muestra autorizada del voucher actual, con plantilla/notas configurables.
- Aceptación: jerarquía legible, salto de página seguro, miembros o `—`, notas públicas sí e internas/proveedor no.
- Verificación: comparación visual, PDF multipágina, accesibilidad documental aplicable y snapshot de datos emitidos.
- Dependencias: APOLLO-042, APOLLO-043, APOLLO-046.

## Checkpoint: Reservaciones completas

- [ ] Los 20 escenarios de `docs/product/reservations-business-rules.md` pasan.
- [ ] El usuario valida calendario, pseudo-voucher y PDF con casos reales.
- [ ] No hay fuga de proveedor ni notas internas.
- [ ] Permisos de Operaciones/Reservaciones/Contabilidad están probados.

## Fase 4 — Operaciones internas

Alcance reducido de M4: operaciones manuales #27–#29 (APOLLO-050–052) y, de #33 (APOLLO-057), no-show, go-show y servicio urgente. Se difieren #30 (APOLLO-053), #31 (APOLLO-054), #32 (APOLLO-056), #34 (APOLLO-058) y el resto de APOLLO-057.

### APOLLO-050 — Fundamento operacional

- Descripción: generalizar el corte de llegada a todos los servicios y completar servicio operativo, misión, paradas ordenadas, asignaciones y eventos sin contaminar la reserva comercial.
- Aceptación: una ruta genera un servicio enlazado; una misión puede ejecutar varios compartidos y un privado permanece exclusivo; los eventos son auditables.
- Verificación: unitarias de invariantes, integración reserva→servicio, contrato de eventos y reconstrucción de proyecciones.
- Dependencias: APOLLO-032, APOLLO-042, APOLLO-043, APOLLO-022.
- Estado: completada el 2026-12-24 con aprobación del propietario; PR #232 y #233 completan el corte de llegada. Cada misión tiene hoy un solo servicio: reunir varios compartidos en una misión pasa a APOLLO-053.

### APOLLO-051 — Torre de control manual

- Descripción: construir línea de tiempo/tabla, filtros, detalle contextual y prioridades 60/120 minutos para transporte y excursiones.
- Aceptación: muestra sin asignar/confirmar, riesgo, retraso, incidentes y no-show/go-show sin depender del mapa. El costo diario se difiere junto con APOLLO-054.
- Verificación: E2E, accesibilidad/teclado, prueba visual y rendimiento superior al día pico conocido.
- Dependencias: APOLLO-050, APOLLO-025.
- Estado: completada el 2026-12-24 con aprobación del propietario; PR #242. La confirmación del proveedor pasa a APOLLO-056 y los incidentes durante la ejecución, a APOLLO-058.

### APOLLO-052 — Elegibilidad y asignación de recursos

- Descripción: disponibilidad y restricciones de choferes, vehículos y proveedores; asignación manual con control optimista.
- Aceptación: capacidad, equipaje, licencia, turno, mantenimiento, acceso y contrato bloquean opciones inválidas; un override permitido exige motivo.
- Verificación: matriz de elegibilidad, concurrencia, doble asignación y auditoría.
- Dependencias: APOLLO-041, APOLLO-050.

### APOLLO-053 — Planificación y composición de misiones

- Alcance vigente (ADR-0030): diferido.

- Descripción: soportar previsión D-7/D-2, coordinación D-1, línea base auditable, paradas y cambios posteriores justificados.
- Aceptación: detecta déficit, servicios sin planificar y conflictos; recomponer no cambia precio ni datos comerciales.
- Recibe de APOLLO-050 (2026-12-24): una misión puede reunir varios servicios compartidos y un privado permanece exclusivo.
- Verificación: simulaciones por horizonte, diffs de línea base y E2E de misión compartida/privada.
- Dependencias: APOLLO-051, APOLLO-052.

### APOLLO-054 — Costos y cierre operacional

- Alcance vigente (ADR-0030): diferido.

- Descripción: calcular y conservar costo estimado, comprometido y real para flota propia/externa y repartir misiones compartidas.
- Aceptación: desglose explicable, evidencias y diferencias; Operaciones entrega a Contabilidad sin crear por sí sola asiento o pago.
- Verificación: casos dorados, invariantes monetarias, reparto reconciliado y permisos negativos.
- Dependencias: APOLLO-041, APOLLO-052, APOLLO-053, APOLLO-033.

### APOLLO-056 — Proveedores y externalización

- Alcance vigente (ADR-0030): diferido.
- Decisión del propietario (2027-01-01), fuera de ese aplazamiento: un proveedor sin tarifa acordada se puede asignar con aviso y un motivo obligatorio, que queda junto al costo del servicio.

- Descripción: cascada configurable de oferta, aceptación, rechazo, expiración, sustitución, datos operativos y SLA.
- Aceptación: evidencia completa; solo proveedores autorizados/vigentes; excursión con transporte incluido no recibe asignación interna ficticia.
- Recibe de APOLLO-051 (2026-12-24): el tablero del día distingue los servicios sin confirmar por el proveedor.
- Verificación: contract tests del adaptador, E2E de aceptación/rechazo/expiración y prueba de no exposición externa.
- Dependencias: APOLLO-041, APOLLO-052, APOLLO-053, APOLLO-054.

### APOLLO-057 — Servicios no previstos e incidencias

- Alcance vigente (ADR-0030): limitado a no-show, go-show y servicio urgente; rescate, sustitución, apoyo y reposicionamiento se difieren.

- Descripción: go-show, no-show, solicitud urgente, rescate, sustitución, apoyo y reposicionamiento con flujos distintos.
- Aceptación: no-show conserva espera/contacto/evidencia; go-show enlaza autorización, ejecución, investigación y regularización; reposicionamiento no crea reserva ficticia.
- Verificación: E2E por tipo, historial inmutable, permisos y conciliación con Reservaciones.
- Dependencias: APOLLO-050, APOLLO-051.
- Estado: completada el 2026-12-24 con aprobación del propietario; PR #234, #239, #240 y #241, con el alcance reducido de ADR-0030.

### APOLLO-058 — Alertas y control en vivo

- Alcance vigente (ADR-0030): diferido; APOLLO-032 solo resalta lo sin asignar o próximo en la vista diaria.

- Descripción: anticipación configurable, incluida una hora, ETA/riesgo derivado, escalamiento, acuse y seguimiento durante ejecución.
- Aceptación: alertas sin duplicados y con dueño; toleran reinicios/reintentos y no permiten saltos de estado silenciosos.
- Recibe de APOLLO-051 (2026-12-24): el tablero del día muestra los incidentes abiertos.
- Verificación: reloj controlado, colas, eventos móviles fuera de orden y escenarios de retraso.
- Dependencias: APOLLO-025, APOLLO-051, APOLLO-057.

### APOLLO-059 — Agrupación y asignación asistidas

- Alcance vigente (ADR-0029/0030): diferida (optimización avanzada posterior al MVP). En el Tramo 1 la asignación es manual.
- Descripción: aplicar restricciones duras, generar alternativas factibles, puntuar y explicar sugerencias sin ejecución automática en el MVP.
- Aceptación: respeta privados, capacidad/equipaje, vuelos, ventanas, máximos de desvío/viaje, habilitación y proveedores; el coordinador aprueba.
- Verificación: casos dorados/adversos, comparación con coordinadores, explicación reproducible y cero violaciones duras.
- Dependencias: APOLLO-053, APOLLO-054, APOLLO-056, APOLLO-057, APOLLO-058.

## Checkpoint: Operaciones completas

- [ ] Los 18 escenarios de `docs/product/operations-business-rules.md` pasan.
- [ ] Coordinación valida una jornada completa desde D-1 hasta cierre.
- [ ] Costos estimado, comprometido y real se reconcilian sin asientos automáticos indebidos.
- [ ] Ningún privado se agrupa y ninguna sugerencia se ejecuta sin aprobación.

## Fase 5 — CRM y ventas

> Alcance vigente (precisión 2026-12-24 de ADR-0029/0030): el CRM completo (`M5`, `#36` a `#43`) sale del MVP y pasa a después del MVP (`tras-mvp`). No se decide todavía cómo implementarlo; cuando se retome, el punto de partida será CRM propio según ADR-0029 §5. Krayin quedó descartado y `#184` cerrado (`docs/audits/krayin-spike-2026-12.md`).

### APOLLO-060 — Cuentas, agencias y contactos 360°

- Alcance vigente (precisión 2026-12-24 de ADR-0029/0030): pospuesto a después del MVP.
- Descripción: extender el maestro canónico de Partes con perfil comercial B2B/B2C, roles de contacto, jerarquías matriz/sucursal, segmentación, responsable, salud y plan de cuenta.
- Aceptación: CRM no duplica personas/empresas; contratos, tarifarios, crédito, reservas y resultados se muestran por referencia o proyección autorizada y respetan permisos.
- Verificación: identidad/deduplicación, jerarquías, aislamiento por operador, accesibilidad y pruebas negativas de costo, proveedor, margen y datos financieros.
- Dependencias: APOLLO-020, APOLLO-023, APOLLO-030.

### APOLLO-061 — Inbox comercial y captura

- Alcance vigente (precisión 2026-12-24 de ADR-0029/0030): pospuesto a después del MVP.
- Descripción: recibir entradas manuales y canales aprobados, registrar fuente/campaña/primera recepción, sugerir duplicados y asignar por regla, carga, mercado, idioma o cuenta.
- Aceptación: cada consulta tiene trazabilidad, responsable o cola visible y SLA; las coincidencias no se fusionan automáticamente y existe cobertura de ausencias.
- Verificación: E2E por canal MVP, casos de duplicado/no duplicado, concurrencia de asignación, calendario laboral, permisos y telemetría sin PII.
- Dependencias: APOLLO-022, APOLLO-025, APOLLO-060.

### APOLLO-062 — Leads, oportunidades y requerimiento turístico

- Alcance vigente (precisión 2026-12-24 de ADR-0029/0030): pospuesto a después del MVP.
- Descripción: modelar lead opcional, oportunidad, requerimiento progresivo y pipeline para B2B, B2C, grupos, VIP, nuevas agencias y ventas adicionales.
- Aceptación: una agencia activa puede crear oportunidad directa; lead, fase, resultado, forecast, prioridad, salud y estados de cotización/factibilidad/traspaso permanecen separados.
- Verificación: E2E de calificación, conversión sin pérdida de cronología, descalificación/nurture/pérdida con motivo, configuración por operador y accesibilidad.
- Dependencias: APOLLO-023, APOLLO-060, APOLLO-061.

### APOLLO-063 — Actividades y comunicaciones

- Alcance vigente (precisión 2026-12-24 de ADR-0029/0030): pospuesto a después del MVP.
- Descripción: cronología, notas, llamadas/correos/reuniones/WhatsApp registrado, planes de actividad, `Mi trabajo`, próxima acción, SLA, escalamiento y reasignación temporal.
- Aceptación: toda oportunidad abierta tiene responsable y próxima actividad o aparece como excepción; consentimiento y plantillas aprobadas se respetan.
- Verificación: reloj controlado, SLA dentro/fuera de horario, notificaciones sin duplicados, cobertura de ausencia, permisos, teclado y lector de pantalla.
- Dependencias: APOLLO-025, APOLLO-062.

### APOLLO-064 — Cotización turística versionada

- Alcance vigente (ADR-0029/0030 y precisión 2026-12-24): pospuesta a después del MVP. En el MVP Reservaciones crea la reserva directamente; ADR-0009 se conserva como diseño futuro.
- Descripción: crear opciones y líneas de traslado/excursión desde catálogo y precios, con moneda, impuestos, vigencia, condiciones, disponibilidad, PDF/correo y evidencia de aceptación.
- Aceptación: emitir congela una versión; cambios crean otra; solo una versión/opción se acepta; la vista externa nunca muestra costo, margen, proveedor o notas internas ni promete cupo no retenido.
- Verificación: casos dorados B2B/B2C/grupo, comparación de versiones, expiración, permisos, snapshot del documento y pruebas de disponibilidad indicativa/retenida.
- Dependencias: APOLLO-023, APOLLO-044, APOLLO-062.

### APOLLO-065 — Reglas comerciales, factibilidad y aprobaciones

- Alcance vigente (ADR-0029/0030 y precisión 2026-12-24): pospuesta a después del MVP. En el MVP Reservaciones crea la reserva directamente; ADR-0009 se conserva como diseño futuro.
- Descripción: aplicar pisos de margen, descuentos, crédito, gratuidad y condiciones por operador/cuenta/producto/moneda/monto; enrutar servicios sin tarifa o especiales a factibilidad.
- Aceptación: ninguna excepción se emite sin la aprobación requerida; la factibilidad conserva respuesta, vigencia y restricciones sin exponer proveedor a usuarios externos.
- Verificación: matriz de políticas/roles, doble control, vencimiento, rechazo, auditoría anterior/propuesto y pruebas negativas de bypass.
- Dependencias: APOLLO-020, APOLLO-041, APOLLO-064.

### APOLLO-066 — Traspaso comercial a Reservaciones

- Alcance vigente (ADR-0029/0030 y precisión 2026-12-24): pospuesto a después del MVP. En el MVP Reservaciones crea la reserva directamente; ADR-0009 se conserva como diseño futuro.
- Descripción: construir el expediente y checklist por traslado, excursión y grupo; Reservaciones puede devolver con motivos o aceptar y convertir mediante su contrato.
- Aceptación: la aceptación comercial no crea reservas; los faltantes bloquean cada conversión; cada reserva prevista nace una sola vez después de la aceptación de Reservaciones y queda enlazada bidireccionalmente con la venta maestra.
- Verificación: contract tests CRM↔Reservaciones, E2E de devolución/corrección/aceptación, reintentos idempotentes, concurrencia, titular obligatorio y pruebas negativas de edición posterior.
- Dependencias: APOLLO-022, APOLLO-031, APOLLO-042, APOLLO-043, APOLLO-064, APOLLO-065.

### APOLLO-067 — Desarrollo de cuentas y analítica comercial

- Alcance vigente (ADR-0029/0030 y precisión 2026-12-24): pospuesto a después del MVP. En el MVP Reservaciones crea la reserva directamente; ADR-0009 se conserva como diseño futuro.
- Descripción: planes de cuenta, prospección, segmentación, revisiones, postventa, reactivación, cross-sell/upsell, pipeline, forecast, conversión, velocidad, margen y atribución.
- Aceptación: los reportes distinguen cotizado, aceptado, reservado, facturado y cobrado; campañas exigen consentimiento y las cifras financieras provienen de proyecciones autorizadas.
- Verificación: reconciliación de métricas con fuentes dueñas, aging/forecast, trazabilidad de atribución, rendimiento, privacidad y escenarios de venta adicional sobre reserva existente.
- Dependencias: APOLLO-025, APOLLO-033, APOLLO-060, APOLLO-063, APOLLO-066.

### APOLLO-068 — Spike Krayin con Keycloak y membresías

- Estado (2026-12-24): cerrado en `docs/audits/krayin-spike-2026-12.md`. Krayin descartado y `#184` cerrado (aceptando la omisión de la Fase 2 por bloqueantes hallados en código). El desarrollo completo del CRM (`M5`) pasa a después del MVP y Keycloak permanece aplazado hasta abrir portales externos; el perfil `Ventas` en `modules/Apollo/Identity` se conserva sin cambios.
- Las líneas siguientes son el encargo original y se conservan como historial. La instalación prevista en «Verificación» se omitió: la lectura del código bastó para descartar Krayin y el propietario lo aceptó el 2026-12-24.
- Descripción: instalar Krayin (MIT, Laravel) y medir si cubre leads, cuentas, contactos y actividades con el modelo de membresías de Apollo (spike S3). Probar primero con el acceso actual (`modules/Apollo/Identity`) y evaluar si hace falta un SSO; si hace falta, usar un Keycloak desechable con el patrón de `docs/audits/keycloak-spike-2026-12.md`.
- Aceptación: se adopta Krayin si no requiere parches grandes; si no, CRM esencial propio con patrones de Atomic CRM. Ese resultado define si hace falta SSO y es el que reabre la decisión sobre Keycloak. Nota en `docs/audits/`, licencia y SBOM revisados, ADR si se adopta o se reabre Keycloak.
- Verificación: instalación local desechable con el acceso actual de Apollo y una prueba negativa de membresía; si requiere SSO, añadir prueba desechable con Keycloak siguiendo el patrón de S1.
- Dependencias: APOLLO-026 (completado en `docs/audits/keycloak-spike-2026-12.md`).

## Checkpoint: CRM Comercial/Ventas completo

Ajuste 2026-12-24 (precisión de ADR-0029/0030): el CRM completo (`M5`, `#36` a `#43`) sale del MVP y pasa a después del MVP (Krayin descartado en `#184`); el MVP cierra únicamente con el Tramo 1 y Finanzas básicas sin pasarela (Tramo 2). Todas las casillas siguientes aplican cuando se retome M5 después del MVP (`APOLLO-060` a `APOLLO-067`).

- [ ] Los 18 escenarios de `docs/product/commercial-crm-operating-model.md` pasan.
- [ ] Comercial valida `Mi trabajo`, pipeline, oportunidad, propuesta, traspaso y cuenta 360° con casos B2B/B2C reales anonimizados.
- [ ] Reservaciones puede aceptar o devolver expedientes sin reservas incompletas ni duplicadas.
- [ ] Cliente/agencia no recibe costo, margen, proveedor o notas internas.
- [ ] Los reportes separan cotizado, aceptado, reservado, facturado y cobrado.

## Fase 6 — Finanzas del MVP

### APOLLO-070 — Decisiones financieras y spike de AureusERP

- Estado: completada el 2027-01-01 con aprobación del propietario; PR #308 (exportación contable) y #309 (restauración del libro).
- Descripción: validar la decisión aprobada en ADR-0012, fijar la versión de AureusERP y cerrar con evidencia los gaps del núcleo financiero del MVP sin modificar el núcleo.
- Aceptación: ADR aprobado define el único libro, piezas reutilizadas/reemplazadas y gaps; el spike demuestra o rechaza con evidencia doble partida, AR/AP, pagos, notas, multimoneda, cierres, aislamiento, extensión por plugin, API e idempotencia.
- Verificación: entorno desechable con casos sintéticos, pruebas negativas multioperador, revisión de licencia/procedencia y exportación/recuperación.
- Dependencias: APOLLO-001, APOLLO-011, APOLLO-014, APOLLO-015.

### APOLLO-071 — Núcleo contable y dimensiones turísticas

- Descripción: configurar plan de cuentas, diarios, periodos, monedas, centros de costo, dimensiones, saldos de apertura, asientos y estados financieros sobre un solo motor.
- Aceptación: agencia, canal, reserva, servicio, ruta, excursión, zona y proveedor son dimensiones reconciliables; los periodos se cierran/reabren con control y ningún tenant ve o contabiliza en otro.
- Verificación: propiedades débito=crédito, integración de asientos, multimoneda, cierre/reapertura, saldos de apertura y pruebas negativas de autorización/tenant.
- Dependencias: APOLLO-020, APOLLO-021, APOLLO-022, APOLLO-070.

### APOLLO-072 — Facturación turística B2B/B2C

- Descripción: crear candidatos facturables desde políticas y resultados operativos, facturas individuales/consolidadas, recibos posteriores al pago, notas, entrega y trazabilidad por línea.
- Aceptación: cada cargo nace una sola vez; reservas suspendidas o canceladas no generan candidatos nuevos ni entran en consolidaciones; una consolidación conserva reserva/servicio/referencia; factura, estado fiscal, entrega y cobro permanecen separados; corregir no sobrescribe el documento emitido.
- Verificación: E2E de prepago, postservicio, corte B2B, B2C, no-show, suspensión, cancelación, gratuidad y go-show; excepción por suspensión/cancelación posterior a factura, concurrencia/reintentos, snapshots y pruebas de no exposición de proveedor/costo.
- Dependencias: APOLLO-033, APOLLO-044, APOLLO-054, APOLLO-071. En el MVP no depende de APOLLO-066: el CRM completo (incluido traspaso comercial) sale a después del MVP (precisión de 2026-12-24 de ADR-0029/0030) y Reservaciones crea las reservas directamente.

### APOLLO-074 — Cuentas por cobrar, cobranzas y crédito

- Decisión del propietario (2027-01-01), pendiente de implementar: el plazo de pago de las agencias es variable y se define en un ajuste de configuración.
- Descripción: aging, vencimientos, estados de cuenta, anticipos, pagos parciales, créditos no aplicados, disputas, promesas, recordatorios y exposición de agencias.
- Aceptación: Comercial/Reservaciones solo consumen una proyección; pagos recibidos no se suponen aplicados; una disputa suspende automatizaciones; límite, exposición y excepciones requieren permisos/aprobación.
- Verificación: E2E de pago parcial, sobrepago, anticipo, múltiples facturas, disputa, promesa y vencido; reloj controlado, conciliación de saldos y pruebas negativas de edición desde CRM/Reservas.
- Dependencias: APOLLO-025, APOLLO-071, APOLLO-072, y el maestro `modules/Apollo/Parties` integrado en el Tramo 1. En el MVP no depende de APOLLO-060: el CRM completo sale a después del MVP (precisión de 2026-12-24 de ADR-0029/0030); la proyección hacia Comercial aplicará cuando M5 se retome.

### APOLLO-075 — Tesorería, caja, pagos y conciliación

- Alcance vigente (ADR-0029/0030): Tramo 2 sin pasarela: solo pagos recibidos por transferencia, efectivo o terminal y conciliación básica. La pasarela se decide en APOLLO-093.
- Descripción: bancos/cajas por moneda, recibos, desembolsos, transferencias, cierres de caja, pasarelas, extractos, partidas no identificadas, reembolsos y conciliación.
- Aceptación: banco y libros permanecen separados hasta conciliar; las sugerencias explican su coincidencia; reversar compensa sin borrar; posición, flujo contable y conciliación muestran diferencias trazables.
- Verificación: E2E uno-a-uno, uno-a-varios, depósitos en tránsito, comisión, reverso, pago no identificado y cierre de caja; concurrencia, idempotencia, doble control y reconciliación matemática.
- Dependencias: APOLLO-025, APOLLO-071, APOLLO-074.

### APOLLO-076 — Cuentas por pagar y liquidación de proveedores

- Decisión del propietario (2027-01-01): quien registra la factura de un proveedor también puede registrar su pago. El pago sigue necesitando la aprobación de una segunda persona.
- Descripción: transformar costos documentados en candidatos de CxP, validar contrato/tarifa + ejecución + documento, resolver discrepancias y preparar obligaciones/corridas de pago.
- Aceptación: estimado, comprometido y real no se sobrescriben; ningún costo se duplica o paga sin evidencia/excepción; una liquidación agrupada conserva el detalle por servicio/reserva.
- Verificación: casos de flota externa, excursión con transporte incluido, diferencia tarifaria, anticipo, parcial, nota y duplicado; quien registra un pago no puede aprobarlo; permisos, concurrencia, trazabilidad servicio→costo→obligación→pago.
- Dependencias: APOLLO-041, APOLLO-054, APOLLO-056, APOLLO-071, APOLLO-075.

### APOLLO-077 — Gastos, anticipos y caja chica

- Alcance vigente (decisión del propietario, 2027-01-01): por ahora un gasto no necesita segunda persona. El dinero que se da a un chofer o empleado (lavar el vehículo, comprar souvenirs para los pasajeros) se registra como gasto al entregarlo, sin anticipo ni liquidación posterior. Se admite un gasto sin comprobante si lleva motivo y queda marcado.
- Descripción: gastos y comprobantes de empleados/choferes para lavado de vehículos, souvenirs, combustible, peajes, estacionamiento, espera, emergencias y otros gastos autorizados.
- Aceptación: cada gasto lleva comprobante o motivo de que falte, con quién lo registró; un comprobante no se registra dos veces; el gasto conserva la reserva cuando corresponda y llega al libro en la cuenta de su categoría.
- Verificación: E2E de registro y anulación, soporte faltante y duplicado; efectivo insuficiente, permisos, auditoría y conciliación al libro.
- Dependencias: APOLLO-054, APOLLO-071, APOLLO-075.

## Checkpoint: Finanzas del MVP completas

- [ ] `/api/apollo/v1/finance/` sale de `tools/api-contracts/development-prefixes.json` en una PR propia y su contrato queda congelado.
- [ ] El spike de AureusERP y el ADR financiero están aprobados antes de extender módulos.
- [ ] Los escenarios del núcleo financiero definidos para el MVP pasan con datos sintéticos y casos reales anonimizados.
- [ ] Reserva/servicio → factura → pago → banco → conciliación → asiento y proveedor → costo → obligación → pago son trazables e idempotentes.
- [ ] El adaptador e-CF permanece aislado y deshabilitado; los PDF del MVP se identifican como documentos internos no fiscales.
- [ ] Los reportes por dimensión reconcilian con el libro y las pruebas multioperador/segregación son negativas y positivas.
- [ ] Travel Easy sigue siendo la fuente oficial hasta la migración aprobada, reconciliada y reversible.

## Fase 7 — Portales y movilidad posteriores al MVP

### APOLLO-055 — PWA de choferes

- Descripción: portal móvil instalable con asignaciones, aceptación/rechazo, navegación, estados secuenciales, espera, incidencias, gastos y cierre.
- Aceptación: mínimo privilegio, acciones idempotentes y cola local limitada; no promete GPS continuo con teléfono bloqueado.
- Verificación: E2E en teléfonos/navegadores reales, instalación, offline/reconexión, batería/red y pruebas negativas de acceso.
- Dependencias: APOLLO-050, APOLLO-052, APOLLO-054, APOLLO-023.

### APOLLO-090 — Spike Bagisto/headless

- Descripción: validar catálogo/checkout contra API Apollo sin duplicar maestros o contabilidad.
- Aceptación: decisión ADR con costo, rendimiento, licencia y mantenimiento.
- Verificación: compra sintética end-to-end.
- Dependencias: APOLLO-044, APOLLO-072, APOLLO-075.

### APOLLO-091 — Portal del cliente

- Descripción: compra, pago, documentos y consulta de reserva.
- Aceptación: experiencia responsive/accesible y datos internos ocultos.
- Verificación: E2E, seguridad, rendimiento y privacidad.
- Dependencias: APOLLO-072, APOLLO-075, APOLLO-090.

### APOLLO-092 — Portal B2B de agencias

- Descripción: permitir que agencias activas creen y consulten sus reservaciones, con múltiples usuarios, visibilidad restringida y edición solo dentro de la ventana autorizada.
- Aceptación: cada agencia solo ve sus propios datos; puede editar durante 24 horas si no existe bloqueo operativo o financiero y después debe solicitar el cambio a Reservaciones; nunca ve proveedor, costo, margen o notas internas.
- Verificación: E2E de alta, creación, edición dentro/fuera de ventana, aislamiento entre agencias, permisos negativos, accesibilidad y auditoría.
- Dependencias: APOLLO-020, APOLLO-022, APOLLO-042, APOLLO-043, APOLLO-045.

### APOLLO-093 — Spike AZUL y decisión de pasarela

- Descripción: comparar AZUL u otro adquirente local (Alcega ya tiene afiliación con AZUL), Stripe mediante empresa estadounidense y un procesador intermedio, antes del portal de agencias o la venta B2C (spike S5).
- Aceptación: nota en `docs/audits/` y ADR con la decisión del mantenedor; la vía de Stripe exige dictamen de contador o abogado.
- Verificación: fuentes oficiales fechadas y, si existe, sandbox sin datos de tarjetas reales.
- Dependencias: antes de APOLLO-091 y APOLLO-092.

## Fase 8 — Finanzas avanzadas y cumplimiento fiscal

### APOLLO-073 — Localización dominicana y e-CF

- Alcance vigente (ADR-0029/0030): proveedor certificado detrás del adaptador (Mseller; respaldos DGMax y Alanube). Se descarta certificar un emisor propio. Activación tras APOLLO-081.
- Descripción: activar el adaptador versionado para tipos de comprobante, firma, envío, respuestas, acuses, rechazo, contingencia, anulación y correlación DGII cuando exista proveedor o ruta de certificación aprobada.
- Aceptación: una solicitud/respuesta repetida no duplica emisión; un e-CF aceptado es inmutable; los esquemas vigentes y el proceso real quedan validados por especialista y certificación/proveedor autorizado.
- Verificación: contract tests por versión XSD/API, sandbox o certificación, casos aceptado/rechazado/error/timeout/contingencia, reintentos y auditoría completa.
- Dependencias: APOLLO-025, APOLLO-072.

### APOLLO-078 — Presupuesto y pronóstico de caja

- Descripción: presupuestos versionados por cuenta/centro/dimensión, aprobaciones, umbrales, variaciones y pronóstico móvil de caja con escenarios y fuentes explicables.
- Aceptación: presupuesto, comprometido, real y pronosticado son magnitudes separadas; el pronóstico no crea asientos; cada ajuste manual registra autor/motivo y los escenarios no alteran el libro.
- Verificación: casos de versión/aprobación/sustitución, alerta/bloqueo, horizonte de 13 semanas, escenarios y variaciones; reconciliación con CxC/CxP/nómina/bancos.
- Dependencias: APOLLO-071, APOLLO-074, APOLLO-075, APOLLO-076, APOLLO-077.

### APOLLO-079 — Control financiero de nómina

- Descripción: integrar una corrida quincenal con datos canónicos de RR. HH., revisión, obligación, fondeo, orden/archivo bancario, pago y conciliación sin duplicar empleados, asistencia o contratos.
- Aceptación: salarios individuales aplican mínimo privilegio; RR. HH. es dueño de novedades y Finanzas del pasivo/pago; fórmulas dominicanas quedan validadas antes de producción.
- Verificación: casos de corrida, corrección, pago agregado, rechazo y conciliación; permisos de privacidad, doble control, asiento y validación laboral/fiscal especializada.
- Dependencias: APOLLO-020, APOLLO-071, APOLLO-075.

### APOLLO-080 — Cierre, auditoría y reportes financieros

- Descripción: checklist y bloqueo de cierres, repositorio de soportes, auditoría, estados financieros, rentabilidad turística y paneles de gestión reconciliados.
- Aceptación: reportes por agencia/canal/reserva/servicio/ruta/excursión/zona/proveedor cuadran con el libro; vendido, reservado, operado, facturado y cobrado no se mezclan; reapertura exige autorización.
- Verificación: los 22 escenarios de `docs/product/finance-operating-model.md`, cierre diario/mensual, reapertura, pruebas negativas multioperador y conciliación independiente de métricas.
- Dependencias: APOLLO-071, APOLLO-072, APOLLO-073, APOLLO-074, APOLLO-075, APOLLO-076, APOLLO-077, APOLLO-078, APOLLO-079.

### APOLLO-081 — Spike proveedor e-CF certificado

- Descripción: verificar que Mseller, DGMax y Alanube figuren en el listado oficial de la DGII, y confirmar soporte ante cambios de norma, API, sandbox y planes (spike S4).
- Aceptación: nota en `docs/audits/`; el adaptador de APOLLO-073 queda como puerto independiente del proveedor.
- Verificación: fuentes oficiales fechadas y sandbox sin datos fiscales reales, si el proveedor lo ofrece.
- Dependencias: no bloquea el MVP; bloquea la activación de APOLLO-073.

## Fase 9 — Migración y lanzamiento de Alcega

### APOLLO-100 — Perfil y mapeo de Travel Easy

- Descripción: inventariar fuentes, campos, zonas horarias, IDs y calidad en modo lectura.
- Aceptación: diccionario, reglas de mapeo y excepciones aprobadas.
- Verificación: conteos y muestras reconciliadas con usuarios operativos.
- Dependencias: APOLLO-042, APOLLO-043, APOLLO-080.

### APOLLO-101 — Importador idempotente

- Descripción: importar mediante IDs o fingerprint temporal, con dry run y reporte.
- Aceptación: ejecutar dos veces no duplica; colisiones van a revisión humana.
- Verificación: ensayos repetidos, rollback y diferencias explicables.
- Dependencias: APOLLO-100.

### APOLLO-102 — Piloto y cutover

- Descripción: operar en paralelo 2–3 días, reconciliar y preparar reversión.
- Aceptación: firma de negocio/finanzas/operaciones y cero discrepancias críticas abiertas.
- Verificación: simulacro de rollback; cambio de fuente solo con aprobación explícita.
- Dependencias: APOLLO-101 y todas las capacidades MVP.

## Fase 10 — Producto comercial multioperador

### APOLLO-110 — Onboarding y configuración por operador

- Descripción: branding, módulos, reglas, usuarios, datos iniciales y feature flags.
- Aceptación: crear un operador nuevo sin cambios de código.
- Verificación: tenant sintético de extremo a extremo.
- Dependencias: APOLLO-021, APOLLO-102.

### APOLLO-111 — Operación SaaS/dedicada

- Descripción: aprovisionamiento, backups, restore, upgrades, soporte y SLA.
- Aceptación: runbooks probados y estrategia de actualización/rollback.
- Verificación: disaster recovery y actualización de tenant de prueba.
- Dependencias: APOLLO-110.

### APOLLO-112 — Release comercial

- Descripción: términos, privacidad, licencias, documentación, soporte y métricas.
- Aceptación: revisión legal, seguridad, accesibilidad y aceptación del cliente piloto.
- Verificación: checklist de release firmada y artefactos reproducibles.
- Dependencias: APOLLO-111.
