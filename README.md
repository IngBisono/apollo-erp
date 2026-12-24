# Apollo

Apollo es el nombre provisional del nuevo ERP turístico de Alcega Travel. El objetivo es construir una plataforma modular para reservaciones, operaciones, CRM, proveedores, ventas B2B/B2C y finanzas, con capacidad de comercializarse posteriormente a otros tour operadores.

## Estado actual

El 2026-12-16 el mantenedor aceptó [ADR-0029](docs/decisions/0029-sustituir-codigo-a-medida-por-servicios-de-terceros.md) (servicios de terceros en lugar de código a medida) y [ADR-0030](docs/decisions/0030-mvp-en-dos-tramos-y-gobernanza-ligera.md) (MVP en dos tramos y gobernanza ligera). El punto de partida del desarrollo es [docs/project/claude-code-handoff.md](docs/project/claude-code-handoff.md).

El desarrollo está iniciado por autorización del propietario. M0 está completado: base Aureus fijada con extensión externa, laboratorio React → API PHP → PostgreSQL + outbox transaccional, inventario legal/SBOM de 577 componentes y gobernanza de `main`. ADR-0025 restablece GitHub Actions como autoridad de integración, con filtros rápidos locales antes del push y `ci-required` como único check requerido. M1 sigue en curso; los módulos turísticos y las pantallas operativas de usuarios todavía no están implementados. Travel Easy sigue siendo la fuente operativa oficial.

En M1, PR #82 integra la consulta interna de eventos de seguridad y PR #83 el contrato inicial de las 17 operaciones de identidad/sesión, cliente TypeScript, documentación API y controles de conformidad/compatibilidad. El inventario legal actual tiene 609 componentes; la cifra anterior corresponde al cierre de M0. Estos avances no completan M1 ni activan un servidor operativo.

PR #86 integra la pantalla local de acceso con sesiones/MFA y pruebas de navegador
contra PHP/PostgreSQL reales. El resto de interfaces de usuarios sigue pendiente.
El incremento de contexto de esa pantalla selecciona un perfil vigente, muestra
su alcance y revalida cada área sin unir permisos. [Controles y límites](docs/development/session-access-ui.md).
PR #87 integra los adaptadores de diagnósticos seguros de APOLLO-025, con revisión
y los cuatro checks verificados. No certifica correlación, métricas, salud ni alertas.

PR #88 integra el contrato read-only de descriptor/layout dedicado como primer
incremento de APOLLO-021/APOLLO-024. Su consumidor CLI conecta el arranque,
configuración y caché por instalación con ese contrato. No activa instalaciones ni demuestra
por sí solo aislamiento físico, vinculación con la base, backup/restore o despliegue.

El siguiente incremento comprueba el vínculo persistente operador/base en la
conexión real de Laravel y rechaza roles administrativos en el runtime dedicado.
Sus pruebas y límites están en `docs/development/database-binding.md`; no completa
la suite multioperador, backup/restore ni M1.

El MVP aprobado es el **back-office interno**. Incluye plataforma, catálogo y tarifas, reservaciones de traslados y excursiones, operaciones manuales y Finanzas básica sin pasarela (precisión de 2026-12-24 en ADR-0029/0030). CRM (M5), portal de agencias, PWA de choferes, venta B2C, optimización avanzada, nómina, finanzas avanzadas y emisión e-CF real son posteriores.

## Documentos principales

- [Plan maestro](tasks/plan.md)
- [Checklist ejecutable](tasks/todo.md)
- [Gobierno y seguimiento en GitHub](docs/project/github-tracking.md)
- [Filtros locales y GitHub Actions](docs/development/local-validation.md)
- [Cierre verificado de M0](docs/project/m0-verification-2026-10-06.md)
- [Correspondencia de tareas e issues](tasks/github-tracker.json)
- [Preguntas de dirección del producto](docs/product/decision-questions.md)
- [Modelo operativo de Comercial/Ventas y CRM turístico](docs/product/commercial-crm-operating-model.md)
- [Reglas de negocio de Reservaciones](docs/product/reservations-business-rules.md)
- [Reglas de negocio de Operaciones y PWA](docs/product/operations-business-rules.md)
- [Referencias de frontend](docs/design/frontend-reference-research.md)
- [Decisiones de arquitectura](docs/decisions/)
- [Entorno local y remediación del baseline](docs/development/local-environment.md)
- [Ejecutar y verificar la base de Apollo](docs/development/core-foundation.md)
- [Identidad y permisos: avance de M1 y trabajo pendiente](docs/development/identity-foundation.md)
- [Autenticación de sesión y MFA: controles, pruebas y límites](docs/development/session-authentication.md)
- [Pantalla local de acceso: verificación y límites](docs/development/session-access-ui.md)
- [Diagnósticos seguros del framework: pruebas y alcance pendiente](docs/development/safe-producer-diagnostics.md)
- [Descriptor de instalación dedicado: contrato y límites](docs/development/deployment-descriptor.md)
- [Arranque CLI dedicado: configuración, caché y límites](docs/development/dedicated-runtime-bootstrap.md)
- [Vínculo operador/base y rol restringido: pruebas y límites](docs/development/database-binding.md)
- [Contrato API inicial: cliente, pruebas y documentación navegable](docs/development/platform-api-contract.md)
- [Matriz de adopción de AureusERP](docs/audits/aureus-adoption.md)
- [Ejecutar el laboratorio React](docs/development/frontend-laboratory.md)
- [Verificar el recorrido persistente React, PHP y PostgreSQL](docs/development/persistent-laboratory.md)
- [Adopción selectiva de Atomic CRM](docs/audits/atomic-frontend.md)

## Inicio técnico

Con Git, Node de `.node-version`, PHP 8.3, Composer y Docker Linux preparados:

```powershell
node scripts/setup-core.mjs
php apps/apollo/artisan apollo:about
node --test tests/core/*.test.mjs
node scripts/verify-core.mjs quality
node scripts/verify-core.mjs integration
```

El instalador descarga el commit aprobado en `apps/core` (ignorado por Git), aplica la composición exacta autorizada —incluidas las correcciones de seguridad y la exclusión móvil de ADR-0018— y no crea una base de negocio ni un administrador. El comando de integración crea y elimina su propia base PostgreSQL; nunca acepta una base de datos externa. No hay aún un servidor web Apollo para uso operativo. Véanse las precauciones y verificaciones completas en la guía técnica.

## Seguimiento del trabajo

- GitHub Issues es la fuente del estado diario de cada tarea `APOLLO-*`.
- GitHub Milestones agrupa las entregas y fases; no se asignan fechas sin aprobación del propietario.
- `tasks/plan.md` conserva arquitectura, secuencia y riesgos.
- `tasks/todo.md` conserva aceptación, verificación y dependencias como especificación de apoyo.
- Cada rama, commit y pull request debe referenciar el issue correspondiente.

## Decisión técnica resumida

- Núcleo ERP: AureusERP, extendido mediante plugins/add-ons y una capa anticorrupción de Apollo.
- Dominio turístico: módulos propios de Apollo. Voyant queda excluido del código y de las dependencias del MVP porque su repositorio no pudo verificarse.
- Línea base: AureusERP fijado al commit `070cacc4ec39939ac3ddbf3f62cbad8bbd0000a9`; las actualizaciones entran únicamente mediante revisión de compatibilidad.
- Frontend operativo: React + TypeScript, separado mediante una API versionada y contratos OpenAPI.
- Administración/finanzas: Filament puede mantenerse inicialmente donde reduzca costo y riesgo.
- CRM: diferido a después del MVP (precisión de 2026-12-24 en ADR-0029/0030). Krayin quedó descartado y `#184` cerrado (`docs/audits/krayin-spike-2026-12.md`); cuando se retome, el punto de partida será CRM propio según ADR-0029 §5 (el diseño completo de ocho módulos permanece como referencia futura).
- Flujo comercial: una oportunidad y una cotización no son reservas; Reservaciones acepta un traspaso validado e idempotente antes de crear la reserva.
- B2C: Bagisto queda reservado para una fase posterior, conectado por API y sin duplicar contabilidad ni datos maestros.
- Diseño: sistema neutral basado en tokens; la identidad visual definitiva queda aplazada.
- Componentes e iconos: uso selectivo de 21st.dev con revisión de licencia, accesibilidad y procedencia por componente.
- Operaciones: servicio operativo → misión → paradas → asignaciones/eventos; despacho manual auditable antes de optimización asistida.
- Choferes: después del MVP interno, el primer cliente móvil será una PWA instalable y de mínimo privilegio; una app híbrida/nativa solo se evaluará si el GPS continuo en segundo plano resulta indispensable.
- Tenancy inicial: código único tenant-aware, con base de datos y despliegue dedicados por operador.
- Finanzas MVP: un solo libro contable AureusERP, factura/recibo, CxC, CxP, caja/bancos, gastos y conciliación básica; e-CF permanece desactivado hasta integración certificada.
- Comercialización: Apollo es propietario, privado y distribuido mediante licencias de uso; las obligaciones de terceros se conservan por dependencia o archivo.

ERPNext y Odoo permanecen como referencias funcionales y visuales por decisión arquitectónica. La política permite dependencias LGPL y MPL controladas, pero no autoriza adoptar automáticamente un sistema completo ni un add-on sin revisar su licencia exacta, procedencia y obligaciones de distribución.
