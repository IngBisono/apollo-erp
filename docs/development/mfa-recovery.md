# Recuperación MFA con verificación personal

Decisión aprobada: [ADR-0021](../decisions/0021-personally-verified-mfa-recovery.md).
Este incremento publica autorización administrativa, **no** la recuperación
completa, una pantalla operativa ni el rescate local del propietario.

## Contrato administrativo

El Administrador general inicia sesión con MFA y selecciona una concesión vigente
sin límite de sucursal. La verificación de identidad ocurre personalmente fuera
del ERP. El sistema registra su constancia; no demuestra que la verificación
humana fue correcta. Motivo y referencia no deben contener documentos, secretos
ni contraseñas.

- `GET /api/apollo/v1/identity/users/{user}/mfa-recovery`: devuelve únicamente
  `user_id`, `revision` y `pending`. No crea estado, no expone factores o grants.
  Requiere `X-Apollo-Membership`; no admite filtros. Una identidad desconocida,
  inactiva, sin concesión vigente o con cualquier historia de otro operador se
  rechaza sin revelar cuál condición falló.
- `POST /api/apollo/v1/identity/mfa-recovery/authorizations`: recibe
  `operation_id`, `user_id`, `expected_revision`, `reason` y `evidence_reference`.
  Exige sesión, MFA vigente, contexto y CSRF. Actor, operador y momento los fija
  el servidor; no admite autorización propia ni administración solo de sucursal.
  Los enteros son números JSON, no texto, fracciones ni booleanos.
  El motivo admite texto multilínea pero no NUL; la referencia no admite
  caracteres de control. La misma validación se conserva en el dominio.

Se reutiliza el caso nativo transaccional: revocar factores/sesiones, rotar
credenciales recordadas, avanzar revisión, bloquear acceso y guardar constancia
ocurren juntos. Un fallo no deja una cuenta parcialmente revocada. Contraseña,
perfiles y permisos permanecen intactos.

La primera respuesta privada y `no-store` muestra una autorización aleatoria de
un uso, válida diez minutos, destinada a entrega personal. La base guarda solo
su hash. No se envía por correo ni aparece en URLs, métricas o historial.

Un replay del mismo actor, UUID e intención devuelve la revisión y caducidad
originales, `replayed=true` y token nulo. Cambiar la intención o usar una revisión
obsoleta devuelve conflicto. Si se perdió la primera respuesta, repetir el UUID
sirve para reconciliar el resultado, **no** para recuperar el secreto. Se debe
renovar la verificación personal y emitir una autorización nueva con UUID nuevo
y revisión consultada; pending nunca se retira por esa renovación.

El replay de una operación ya confirmada se puede reconciliar incluso si después
la cuenta fue desactivada o adquirió una membresía de otro operador. Devuelve
solo el recibo histórico propio, no su estado actual; nunca vuelve a revocar,
emitir token o habilitar la recuperación. Sigue exigiendo autoridad y MFA vigentes
del aprobador original. Toda autorización nueva, consulta actual, inicio y
confirmación conservan la denegación de cuentas ajenas/compartidas o inactivas.

## Verificación y límites

`node scripts/verify-session-auth.mjs integration mfa-administration` prepara
PostgreSQL/HTTP/SMTP loopback propios. Usa TOTP y cookies reales del aprobador;
prueba CSRF/origen, otros perfiles, administrador de sucursal, usuario ajeno,
historia extranjera activa/inactiva, constancia y tipos inválidos, rollback de
inserción del grant, replay/conflicto, sesión anterior revocada y bloqueo de
login/inscripción ordinarios. Los snapshots comprueban permisos/contraseña
intactos y ausencia del token en el grant. No envía comunicaciones externas.

Los mismos casos forman parte de la suite completa y del modo de conformidad
HTTP de contratos. La existencia del test no certifica ejecución: los resultados
vigentes se conservan en el ledger de este incremento.

Siguen dentro del alcance pendiente de M1: inicio/confirmación HTTP de nueva MFA
con sesión y autorización personal, interfaz accesible, limpieza periódica,
rescate local exclusivo del propietario, soporte temporal y aceptación conjunta.
No habilitar este flujo con cuentas reales hasta su validación completa.
