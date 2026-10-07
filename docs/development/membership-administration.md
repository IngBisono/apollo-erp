# Administración auditada de membresías — APOLLO-020

Estado: administración backend integrada mediante PR #77 el 2026-10-06; consulta paginada e historial integrados mediante PR #79. Los incrementos siguientes se rastrean en issue #9. No completa APOLLO-020 ni M1. No crea usuarios reales, portales ni un entrypoint de producción.

## Alcance y límites

El Administrador general puede conceder, revisar, reactivar o revocar membresías de usuarios canónicos ya vinculados al operador. No copia usuarios ni modifica roles globales de Aureus. [Alta e invitación](user-onboarding.md) crea únicamente identidades nuevas mediante su caso de uso independiente; no se simula un alta con este endpoint de membresías. El soporte técnico temporal, la recuperación tras perder todos los factores y la interfaz permanecen pendientes. El contrato de consultas se describe en [directorio e historial](membership-queries.md).

Los perfiles base v1 conservan su matriz. El paquete adicional explícito `reservation-payments:v1` solo se combina con Reservaciones v1 y añade `reservations.collect_payment`, no reembolsos ni tesorería. También exige MFA: una sesión que no lo haya verificado deja de ser válida al conceder el paquete. Se versiona la concesión; no se modifica silenciosamente el significado del paquete base.

Una suplencia usa otra membresía con perfil, sucursal, motivo e inicio/fin explícitos. El usuario selecciona ese contexto; no se mezclan las capacidades de todas sus membresías. La vigencia termina sin cron ni borrado. Un administrador temporal no puede conceder acceso activo más allá de su propia vigencia.

## Controles

- Administración requiere una sesión Apollo válida, MFA y `identity.members.manage` dentro del operador configurado.
- Ningún administrador puede modificar sus propias membresías, ni concederse otra mediante un ID nuevo. La gestión de su acceso requiere otro administrador autorizado; el bootstrap inicial no se realiza con este endpoint.
- Se comprueban tanto la sucursal anterior como la nueva. No se puede mover una membresía ajena a una sucursal propia para ganar autoridad sobre ella.
- El motivo es obligatorio. Cada cambio conserva actor/membresía, operador, motivo, instante inequívoco y snapshots anterior/nuevo. El administrador que registra la decisión personal queda identificado; no se inventa un proceso electrónico de aprobación.
- PostgreSQL serializa cambios de un operador mediante un advisory lock transaccional y bloquea los usuarios canónicos en orden. La autoridad y el reloj se leen después de obtener los locks. La escritura de membresía y auditoría usa una sola conexión/transacción.
- `expected_revision` impide sobrescribir una edición concurrente. Un conflicto devuelve 409 y no cambia nada.
- `operation_id` identifica el comando. Un reintento idéntico del mismo actor devuelve su resultado original sin duplicar auditoría ni restaurar una revisión anterior. Reutilizar la operación con otros valores devuelve 409.
- No hay endpoint de borrado ni modificación de la auditoría. Revocar es una revisión con `active=false`; el historial conserva las concesiones anteriores. La FK impide borrar una membresía con evidencia asociada.
- La consulta de capacidades se hace en cada petición. Revocar un contexto no elimina otros contextos vigentes del usuario. Añadir autoridad financiera exige la misma política MFA que el acceso financiero.

## Contrato provisional

Prefijo `/api/apollo/v1/identity`, `X-Apollo-Membership` y `X-CSRF-TOKEN`; cookies de sesión y origen configurado. Campos ajenos, versiones desconocidas, fechas relativas o sin offset y paquetes no admitidos se rechazan.

| Método/ruta | Acción |
| --- | --- |
| `POST /memberships` | Crear con `expected_revision=0`; el ID de la membresía es `operation_id` |
| `PATCH /memberships/{id}` | Revisar/reactivar/revocar con la revisión actual; siempre genera una revisión nueva |

Ambos reciben `operation_id`, `user_id`, `profile`, `package_version`, `additional_package` opcional, `branch_id` opcional, `active`, `starts_at`, `ends_at` opcional, `expected_revision` y `reason`. Las fechas siguen `YYYY-MM-DDTHH:mm:ss±HH:mm`; se normalizan a UTC. La revocación envía la configuración vigente con `active=false`. Usuario y operador de una membresía existente no pueden cambiar.

Respuestas: 200 snapshot de la revisión aplicada; 403 sin autoridad/alcance; 409 conflicto de revisión/operación; 422 entrada inválida; 401/419 para sesión/CSRF. No se devuelven correo, contraseña, secretos MFA ni datos financieros. APOLLO-022 formalizará estos contratos; no queda cerrado por esta entrega.

## Verificación

```powershell
node scripts/verify-identity.mjs unit
node scripts/verify-identity.mjs quality
node scripts/verify-identity.mjs integration
node scripts/verify-session-auth.mjs integration
node scripts/verify-core.mjs integrity
```

Se usan exclusivamente PostgreSQL y cuentas sintéticas desechables. La matriz/unidad prueba los límites de capacidades/tiempo y no sustituye las pruebas PostgreSQL y HTTP. La suite HTTP completa conserva sesiones, MFA y recuperación de contraseña. No ejecutar simultáneamente runners de base de datos sobre el mismo checkout.

Para aislar fallos de este tramo puede ejecutarse `node scripts/verify-session-auth.mjs integration administration`. Este diagnóstico usa los mismos casos y controles, pero no sustituye la suite completa requerida en CI.
