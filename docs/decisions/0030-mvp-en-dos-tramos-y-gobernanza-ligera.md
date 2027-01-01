# ADR-0030: MVP en dos tramos, aislamiento por operador diferido y gobernanza ligera

- Estado: Aceptado por el mantenedor en entrevista el 2026-12-16
- Fecha: 2026-12-16
- Decisor: mantenedor (Javier)
- Referencia: enmienda parcial a ADR-0009, ADR-0011, ADR-0015 y ADR-0027; complementa ADR-0003 y [ADR-0029](0029-sustituir-codigo-a-medida-por-servicios-de-terceros.md)

## Contexto

M1 sigue abierto y no existe una sola pantalla de negocio. Cuatro cargas lo explican: identidad a medida, aislamiento y despliegue por operador, gobernanza pesada y un MVP con cuatro dominios grandes a la vez. Hoy Alcega Travel es el único operador, con menos de diez empleados.

## Decisiones

### 1. MVP en dos tramos

- **Tramo 1:** plataforma mínima, catálogo y tarifas, reservaciones de traslados y excursiones, y operaciones manuales. Es lo que Alcega usa cada día.
- **Tramo 2:** CRM esencial (leads, cuentas, contactos y actividades) y finanzas básicas sin pasarela de pago. Enmendado el 2026-12-24: solo finanzas básicas; el CRM pasa a después del MVP.
- Esto enmienda el alcance de ADR-0011. El portal de agencias, la PWA de choferes, la venta B2C, los avisos por WhatsApp y la optimización avanzada siguen posteriores.

### 2. Flujo comercial completo diferido

- Se posponen la cotización turística versionada, la factibilidad y aprobaciones comerciales, el traspaso a Reservaciones y la analítica comercial avanzada.
- En el MVP Reservaciones crea la reserva directamente. ADR-0009 sigue vigente como diseño del flujo futuro, y sus reglas se aplican cuando se implemente.
- Las reglas de dominio de `AGENTS.md` sobre oportunidad, cotización y traspaso se conservan para ese momento y no se implementan antes.

### 3. Aislamiento y despliegue por operador diferidos

- ADR-0003 (instalación dedicada por operador) sigue siendo la arquitectura objetivo. No se implementa su operación multioperador mientras Alcega sea el único cliente.
- Se detiene APOLLO-021 salvo lo que ya está integrado y los respaldos con restic hacia R2 (ADR-0029). Quedan en espera: las cuentas de sistema por instalación con systemd de ADR-0027, el ciclo de vida de despliegue por operador y los recibos de restauración multioperador.
- No se borra el código integrado (descriptor, vínculo operador-base, runtime dedicado). El operador único se sigue fijando con `APOLLO_OPERATOR_ID` para no cerrar la puerta a la fase multioperador (M10).

### 4. Gobernanza ligera

Cambia la forma de documentar y verificar, no el nivel de seguridad.

- **Gates.** No se crean más archivos `GATES.*.md` por tema. Los existentes se conservan como historial. Los gates se definen en la descripción de la PR, y solo para auditorías exhaustivas o trabajo autónomo de varias partes.
- **ADR.** Solo cuando una decisión cambia arquitectura, alcance, licencias, un límite de seguridad, o incorpora o reemplaza un servicio o dependencia de peso. Lo demás va en la PR.
- **Documentación por incremento.** No se crea un documento nuevo en `docs/development/` con su apartado de límites por cada PR. Se actualiza el documento existente del área, con pocas líneas.
- **Evidencia en la PR.** Enlace a la ejecución de `ci-required` de la revisión exacta y tres a cinco líneas sobre qué se probó. No se redactan hojas de evidencia aparte.
- **Aceptación.** Una issue se cierra cuando sus criterios reducidos pasan en CI. Se mantiene un solo cierre integral por milestone (CP3, con `full=true`). Se elimina la aceptación independiente por issue (CP2) para los milestones nuevos.
- **Informes de agentes.** Siguen siendo afirmaciones que se verifican contra código, pruebas y comandos, pero sin documento de reconciliación aparte.

Se conservan sin cambios:

- `ci-required` como único check requerido (ADR-0025), PR con conversaciones resueltas, sin bypass, sin force-push ni borrado de `main`.
- Se puede fusionar una PR con `ci-required` en verde y la revisión independiente de Claude mediante GitHub Actions sin hallazgos bloqueantes sobre la revisión exacta. Requieren aprobación expresa del propietario las dependencias de peso, ADR y gobernanza, el cierre de issues y milestones, y las demás acciones protegidas enumeradas en §4.
- Sin acciones de producción, sin gasto, sin creación de runners, sin activar secretos, sin datos reales de pasajeros y sin borrar originales locales sin autorización.
- Inventario SBOM y de licencias para toda dependencia nueva.
- No modificar el núcleo de AureusERP.
- Pruebas de autorización, aislamiento, idempotencia y auditoría proporcionales al riesgo.

Recortar los filtros de los workflows de GitHub Actions queda como un spike aparte, con aprobación del propietario. Este ADR no modifica ningún workflow.

### Precisiones del propietario (2026-12-16)

- El Tramo 1 empieza por el corte vertical de llegada (#15 → #16 → #17) y después amplía catálogo, reservaciones y operaciones.
- M4 se reduce a «operaciones manuales»: #27, #28, #29 y, de #33, no-show, go-show y servicio urgente. Se difieren #30, #31, #32, #34 y el resto de #33.
- Claude mediante GitHub Actions es el revisor independiente de las PR; la revisión debe corresponder a la revisión exacta. Siguen requiriendo aprobación expresa del propietario las dependencias de peso, ADR y gobernanza, el cierre de issues y milestones, y todo lo demás ya enumerado en §4: producción, gasto, secretos, datos reales de pasajeros y borrado de originales locales.

## Consecuencias

- M1 se cierra con criterios reducidos: #9 queda en espera de la decisión de Keycloak (cerrada el 2027-01-01, ver su precisión), #10 se limita a respaldos, #11 y #13 se conservan, #12 se limita a tokens y componentes mínimos, y #14 se reemplaza por Sentry y el monitor de disponibilidad. El detalle está en el [traspaso](../project/claude-code-handoff.md).
- El desarrollo del Tramo 1 puede empezar sin esperar a que todo Identity esté cerrado, siempre que consuma el contrato de identidad existente.
- Riesgo asumido: sin aislamiento multioperador ni gobernanza completa, vender Apollo a otros operadores exigirá retomar ese trabajo antes de M10.

### Precisión del propietario (2026-12-18)

- Hasta que cierre el Tramo 1, las rutas `/api/apollo/v1/catalog/`, `/api/apollo/v1/parties/`, `/api/apollo/v1/rates/`, `/api/apollo/v1/reservations/`, `/api/apollo/v1/operations/` y `/api/apollo/v1/excursions/` quedan «en desarrollo» mediante lista explícita en `tools/api-contracts/development-prefixes.json`, leída siempre desde la base protegida (sesión, identidad y esquemas compartidos permanecen congelados). Al cerrar el Tramo 1 esta lista se vacía en una PR propia.

### Precisión del propietario (2026-12-24)

- El CRM completo (`M5`, `#36` a `#43`) pasa a después del MVP; Krayin queda descartado y `#184` cerrado ([ADR-0029](0029-sustituir-codigo-a-medida-por-servicios-de-terceros.md)).
- El **Tramo 2** queda integrado únicamente por **finanzas básicas sin pasarela de pago** (`M6`). El **Tramo 1** no cambia.
- Las dependencias financieras de Tramo 2 que apuntaban a CRM (`APOLLO-072` respecto a `APOLLO-066` y `APOLLO-074` respecto a `APOLLO-060`) se resuelven en el MVP consumiendo directamente `Parties`, `Catalog`, `Reservaciones` y `Operaciones`; la integración con CRM aplicará solo cuando M5 se retome después del MVP.

### Precisión del propietario (2027-01-01)

- Las rutas `/api/apollo/v1/finance/` quedan «en desarrollo» hasta que cierre el Tramo 2, con la misma lista y las mismas condiciones que la precisión del 2026-12-18. Esto la modifica: al cerrar el Tramo 1 salen de la lista las seis rutas de entonces, no la lista completa.
- `#9` se cierra. Keycloak deja de condicionarla y sigue aplazado hasta abrir portales externos.
