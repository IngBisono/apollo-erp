# Recuperación MFA con verificación personal

Decisión aprobada: [ADR-0021](../decisions/0021-personally-verified-mfa-recovery.md).
Estos incrementos publican autorización administrativa e inscripción HTTP tras
entrega personal, **no** la recuperación completa con pantalla operativa,
limpieza periódica y rescate local del propietario. Su aceptación sigue pendiente
de los gates de cada incremento y de la composición final de M1.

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

## Inscripción tras entrega personal

El usuario obtiene una sesión anónima y CSRF mediante `GET /api/apollo/v1/session`.
`POST /session/mfa/recovery/start` recibe únicamente `email`, `password` y
`authorization_token`, nunca operador, usuario ni permisos. Contraseña sola no
sirve. El caso canónico consume el grant y crea el desafío bajo lock en una misma
transacción, después de validar identidad activa/exclusiva, revisión y vigencia.
El ID de sesión se rota y el desafío se liga a su HMAC. Solo el servidor conserva
las coordenadas del desafío; no guarda el token ni el secreto en esa sesión.

Las denegaciones de cuentas desconocidas y credenciales incorrectas atraviesan
el `Timebox` canónico de Laravel con el mismo mínimo de 200 ms del login, sin
salida anticipada. Es una mitigación de diferencias temporales de validación,
no una promesa de latencia constante de red, base o hash bajo cualquier carga.

La primera respuesta privada muestra el secreto para configurar el autenticador
y `expires_in=300`, sin autenticar. Tras una respuesta perdida no se repite
automáticamente: el grant pudo consumirse y debe renovarse la verificación
personal. Ninguna consulta recupera el secreto.

`POST /session/mfa/recovery/confirm` recibe exclusivamente un `code` TOTP de seis
dígitos. El desafío vigente de esa sesión conserva un presupuesto persistente de
cinco intentos incorrectos; otra sesión, identidad compartida, cambio de contraseña,
renovación de autorización o caducidad lo invalida. Activación, revisión, retiro
del bloqueo y auditoría son atómicos. La sesión nueva usa el fingerprint capturado
durante el commit, no una revisión reconstruida posteriormente. Se muestran una
sola vez ocho códigos nuevos; contraseña y permisos permanecen intactos.

Si se perdió esa confirmación, consultar la sesión o iniciar sesión con el nuevo
autenticador no vuelve a entregar los códigos. Cancelar mediante logout abandona
la sesión, pero no libera pending ni devuelve el grant a estado reutilizable.
Los desafíos caducados requieren renovación personal; no hay fallback por correo.
La limpieza periódica de sus secretos cifrados se mantiene pendiente.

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

`node scripts/verify-session-auth.mjs integration mfa-recovery` usa PostgreSQL,
cookies/TOTP y APIs canónicas reales para la inscripción posterior. Incluye
controles positivos, CSRF/origen, grant consumido/caducado, desafío de sesión ajena,
cancelación, cambio de contraseña/identidad, límite persistente y rollback de
auditoría. No comunica con cuentas reales ni con servicios de correo externos.

Siguen dentro del alcance pendiente de M1: aceptación integrada de recuperación
con sesión y autorización personal, interfaz accesible, limpieza periódica,
rescate local exclusivo del propietario, soporte temporal y aceptación conjunta.
No habilitar este flujo con cuentas reales hasta su validación completa.
