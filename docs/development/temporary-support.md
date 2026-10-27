# Soporte técnico temporal — APOLLO-020

Estado: base de autorización y API en desarrollo en M1. No completa la interfaz
de soporte, la aceptación conjunta de Identidad ni la issue #9.

## Concesión y límites

El perfil `technical-support` reutiliza el usuario canónico, las membresías y
las transacciones auditadas existentes. Requiere ticket, motivo, inicio y fin
explícitos. El ticket admite de 1 a 120 letras ASCII, números, punto, guion,
guion bajo o barra; no es un campo para contraseñas ni documentos personales.
La aprobación personal la obtiene y registra el Administrador general. Apollo
no sustituye esa comprobación por un circuito electrónico de aprobación.

Soporte exige MFA y solo recibe `technical.diagnostics.view`. No recibe consulta
comercial, finanzas, auditoría general, gestión de usuarios, aprobación gerencial
ni recuperación MFA de terceros. Su vigencia termina en el instante de fin,
sin esperar mantenimiento. Revocar conserva la membresía, el ticket y el
historial; una sesión sin otro acceso vigente se invalida en la siguiente petición.

La autoridad y el reloj se comprueban después de los bloqueos transaccionales.
Un administrador temporal no puede conceder acceso que exceda su propio mandato.
No hay autoasignación; soporte y perfiles de negocio no se convierten entre sí
dentro de una misma concesión. Otro acceso requiere una concesión explícita.

Cada cambio usa `operation_id` y `expected_revision`. Ticket y vencimiento forman
parte del comando; cambiar el ticket de un reintento genera conflicto. Una
repetición idéntica devuelve el resultado original y no restaura revisiones ni
duplica evidencia. Los comandos de perfiles anteriores conservan su fingerprint.

## API y compatibilidad

Las operaciones publicadas de Identidad conservan sus esquemas y sus cinco
perfiles de negocio. El directorio/contexto anterior no expone las concesiones
de soporte. Las nuevas operaciones tienen esquemas `Support*` independientes,
en el mismo documento OpenAPI v1:

| Método y sufijo de `/api/apollo/v1/identity/support` | Uso |
|---|---|
| `GET /` | Concesiones propias de soporte vigentes, con ticket y fin |
| `POST /memberships` | Conceder soporte a una cuenta ya vinculada |
| `PATCH /memberships/{id}` | Revisar o revocar esa concesión |
| `POST /users/invite` | Invitar una identidad canónica nueva para soporte |
| `GET /memberships` | Directorio administrativo de soporte |
| `GET /memberships/{id}/history` | Historial administrativo de la concesión |

Las operaciones administrativas requieren la membresía autorizada del
administrador y su MFA; las mutaciones conservan CSRF, origen y límite de intentos.
El técnico solo consulta sus concesiones. No se incorporan paquetes ni roles
globales upstream. Los esquemas generados y la documentación deben comprobarse
contra el contrato del commit base protegido; no se relaja el verificador.

## Verificación y aceptación pendiente

```text
node scripts/verify-identity.mjs unit
node scripts/verify-identity.mjs quality
node scripts/verify-identity.mjs integration
npm --prefix tools/api-contracts run verify
node tools/api-contracts/check-compatibility.mjs <SHA del commit base>
```

La suite de integración usa PostgreSQL desechable y el kernel HTTP real de
Laravel. Sus peticiones simulan una autenticación completada: no prueban por sí
solas contraseña, cookies, entrega de invitación ni MFA en un navegador.
La cobertura de sesión/HTTP por socket, los consumidores de las rutas nuevas,
la pantalla de diagnóstico y la revisión/CI del candidato final siguen pendientes.
La migración descendente elimina la columna del ticket; un rollback de una
instalación usada requiere el procedimiento de backup/restore aprobado, sin
confundir la regresión de esquema en fixtures con recuperación de datos reales.
