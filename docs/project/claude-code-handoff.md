# Traspaso a Claude Code: arranque del desarrollo

Fecha: 2026-12-16. Autoridad: [ADR-0029](../decisions/0029-sustituir-codigo-a-medida-por-servicios-de-terceros.md) y [ADR-0030](../decisions/0030-mvp-en-dos-tramos-y-gobernanza-ligera.md), aceptados por el mantenedor. Si este documento y un ADR anterior difieren, mandan 0029 y 0030.

## Lectura obligatoria, en orden

1. `AGENTS.md` y `CONTRIBUTING.md` (reglas de seguridad y flujo).
2. ADR-0029 y ADR-0030 (qué cambió).
3. `README.md`, `tasks/plan.md` y `tasks/github-tracker.json` (contexto y numeración APOLLO-xxx).

## Reglas que no cambian

- Sin acciones de producción, gasto, datos reales de pasajeros, secretos en el repositorio ni cambios manuales en `apps/core`.
- La revisión independiente de las PR la realiza Claude mediante GitHub Actions. Una PR puede fusionarse con `ci-required` verde y sin hallazgos bloqueantes sobre la revisión exacta; el propietario conserva aprobación expresa para dependencias de peso, ADR y gobernanza, cierre de issues y milestones, producción, gasto, secretos, datos reales y borrado de originales.
- Travel Easy sigue siendo el sistema oficial hasta una migración aprobada.
- `ci-required` sigue siendo el único check requerido (ADR-0025).
- Cada dependencia nueva lleva revisión de licencia e inventario SBOM.

## Qué se construye (Tramo 1)

Orden sugerido, un incremento coherente por PR:

1. **Corte vertical de llegada (#15 → #16 → #17), consumiendo el contrato de identidad existente.** El mantenedor decide con el spike S1 si sigue el login actual o Keycloak.
2. **Catálogo y tarifas.** Servicios, rutas, zonas, vehículos y tarifas autorizadas, con la excepción auditable de `tarifa pendiente`.
3. **Reservaciones.** Traslados y excursiones, titular principal obligatorio y creación directa (sin traspaso comercial).
4. **Operaciones manuales.** Asignación de unidades, listas de salidas y estados.

Después, el Tramo 2: finanzas básicas sin pasarela (ADR-0030 y precisión de 2026-12-24). El CRM completo (M5, `#36` a `#43`) pasa a después del MVP; Krayin quedó descartado y `#184` cerrado (`docs/audits/krayin-spike-2026-12.md`).

## Qué ya no se construye

- Del código pendiente de APOLLO-020: ejecutor del rescate del propietario, entrega de autorizaciones, limpieza periódica e identidades externas de agencias (el perfil `Ventas` ya integrado en `Identity` se conserva sin tocar código).
- Formato de respaldo propio con cifrado a mano (APOLLO-021) y almacén de métricas RED propio (APOLLO-025).
- En el MVP no se construye el CRM (M5, `#36` a `#43` pasan a después del MVP), ni cotización versionada, factibilidad, traspaso a Reservaciones y analítica comercial (APOLLO-064 a 067), pasarela de pago o avisos por WhatsApp.
- Aislamiento y despliegue multioperador (cuentas de sistema por instalación, ADR-0027) hasta M10.

No se borra el código integrado en `modules/Apollo/Identity`; Keycloak permanece aplazado hasta abrir portales externos (precisión de 2026-12-24 en ADR-0029).

## Spikes, en este orden de prioridad

| Id | Spike | Resultado esperado |
|---|---|---|
| S1 | Keycloak con Laravel/AureusERP | Decide qué sobrevive de `modules/Apollo/Identity` |
| S2 | R2 y Sentry, capas gratuitas | Límites vigentes (Sentry 5.000 frente a 50.000 errores al mes) y filtrado de datos personales |
| S3 | Krayin con Keycloak y membresías | Cerrado el 2026-12-24 (`docs/audits/krayin-spike-2026-12.md`): Krayin descartado, `#184` cerrado y todo el CRM (`M5`) pospuesto a después del MVP; al retomarlo se parte de CRM propio (ADR-0029 §5) |
| S4 | Proveedor e-CF (Mseller; respaldos DGMax y Alanube) | Verificar contra el listado de la DGII y el soporte |
| S5 | AZUL y decisión de pasarela | Antes del portal de agencias o B2C. Alcega ya tiene afiliación con AZUL |

Cada spike se documenta en una nota breve en `docs/audits/` y, si cambia la arquitectura, en un ADR.

## Servicios elegidos

Respaldos con restic o pgBackRest hacia Cloudflare R2; Sentry y monitor externo; Resend para correo; Google Maps Routes (tiempos, sin mapa) detrás de un puerto propio; frontend nuevo con TanStack Router y Query, React Hook Form y Radix o shadcn.

## Seguimiento en GitHub

Actualizado el 2026-12-24. Las issues llevan las etiquetas `tramo-1`, `tramo-2`, `diferido`, `tras-mvp` y `spike`, y las afectadas abren con la sección «Alcance vigente — ADR-0029 y ADR-0030». Los cinco spikes son APOLLO-026 (S1, #182, cerrado), APOLLO-027 (S2, #183), APOLLO-068 (S3, #184, cerrado el 2026-12-24), APOLLO-081 (S4, #185) y APOLLO-093 (S5, #186). Las descripciones de M1, M2, M5, M6, M7, M8 y M10 reflejan el recorte y la salida de M5 a después del MVP, y `tasks/github-tracker.json` y `tasks/todo.md` lo replican.
