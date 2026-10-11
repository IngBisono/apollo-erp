# Recuperación de contraseña — APOLLO-020

Estado: backend integrado mediante PR #76, cliente de navegador mediante PR #102 y pantalla de solicitud/reset mediante PR #103. Los cuatro checks protegidos pasaron sobre `6bda88f94713a6dda82e023c0db84fae56397d50`; la integración produjo `f24e8b046b1f8116fdecb6e8c5e51aae64cfa863`. No completa APOLLO-020, recuperación de todos los factores MFA ni producción. No se configuran destinatarios ni SMTP reales.

## Modelo

Se reutilizan el usuario Aureus, el broker `users` de Laravel, `password_reset_tokens` y `jobs`. No hay otro almacén de credenciales ni algoritmos propios de generación/hash. La solicitud requiere una identidad activa con membresía vigente del operador configurado. Correo desconocido, desactivado, ajeno, sin membresía o con token solicitado recientemente reciben la misma respuesta; la solicitud no cambia contraseña, MFA ni permisos.

Los tokens canónicos son aleatorios, hasheados, caducan en 60 minutos y solo sirven una vez. El broker limita la generación a un token por minuto. La solicitud tiene un tiempo mínimo de 300 ms y no ejecuta SMTP: se encola una notificación cifrada para evitar el token en texto plano en `jobs`. Esto reduce diferencias de tiempo, pero no certifica una ausencia absoluta de canales temporales bajo carga.

Solicitud y reset usan el mismo lock compartido por correo, y bloqueo de la fila canónica. En el reset se valida de nuevo el token después del bloqueo. Contraseña, evento `password_reset`, consumo del token y aviso de cambio participan en la misma transacción. La contraseña nueva cambia la huella de las sesiones Apollo; se cierra la sesión de quien envió el reset y no se inicia sesión automáticamente. MFA y membresías no se modifican. El aviso de cambio no contiene contraseña ni token.

## Configuración fail-closed

- `APOLLO_FRONTEND_ORIGIN`: origen fijo HTTPS, sin usuario, ruta, query ni fragmento. HTTP solo en `local/testing` sobre `localhost` o `127.0.0.1`.
- `MAIL_MAILER=smtp`: no se admite `log`, `array` ni failover a logs. Dejar `MAIL_URL` sin definir o como `null` (no como cadena vacía); usar `MAIL_HOST/PORT/USERNAME/PASSWORD`. No se admiten overrides de URL ni el antiguo `mail.driver` que pudieran cambiar el transporte efectivo a logs. Los jobs vuelven a validar esta configuración antes de enviar.
- SMTP remoto exige TLS obligatorio y validación de certificado: puerto 465 (esquema efectivo `smtps`), o configuración explícita `mail.mailers.smtp.require_tls=true` para STARTTLS. `MAIL_ENCRYPTION=tls` por sí solo no garantiza esto con el transporte instalado. No se admite `verify_peer=false`. SMTP sin TLS solo se permite en `local/testing` hacia `localhost/127.0.0.1`; producción no tiene esa excepción. Las pruebas contrastan la política con el transporte real sin conectar a un servidor remoto.
- `QUEUE_CONNECTION=database`: `jobs` en la misma conexión que tokens/auditoría. La inserción cifrada ocurre antes del commit, dentro de la transacción; el worker no ve el job hasta que se confirma. No SMTP síncrono, ni job diferido fuera de la transacción.
- Requiere el cache compartido de sesión existente. No usar workers con otro operador/configuración/origen. Un enlace pendiente no se entrega si el token o la membresía ya no son vigentes.
- El aviso de un cambio de contraseña ya confirmado sí se entrega aunque después se desactive la cuenta o se revoque su membresía: es una alerta de seguridad, no un enlace que conceda acceso. Sigue sujeto al origen/transporte seguro y no incluye credenciales.
- Desplegar requiere SMTP real autorizado, HTTPS, worker supervisado, tratamiento privado de fallos y limpieza de tokens expirados con `auth:clear-resets`. Esa operación de producción no se ejecuta aquí.

El enlace `/recuperar-acceso#token=...&email=...` deriva solo de configuración, nunca de `Host` ni un `return_url` del cliente. La pantalla limpia fragmento, query e historial antes de renderizar o iniciar la lectura de sesión. Solo acepta un fragmento exacto con correo y token; rechaza parámetros de consulta, duplicados y datos adicionales. No incorpora servicios externos ni analítica.

## Contrato provisional

Rutas bajo `/api/apollo/v1`, con cookie y `X-CSRF-TOKEN`, mismo `Origin`, respuestas privadas `no-store` y sin redirecciones:

| Ruta | Resultado |
| --- | --- |
| `POST /session/password/request` con `email` | 202 `reset_link_requested`, independientemente de existencia/elegibilidad |
| `POST /session/password/reset` con `email`, `token`, `password`, `password_confirmation` | 200 `password_reset` y CSRF nuevo; enlace inválido/caducado/revocado/reutilizado: 422 `reset_invalid` |

No se aceptan campos adicionales. Contraseña: mínimo 12 caracteres, máximo 72 bytes para evitar truncamiento bcrypt, sin nulos y confirmada. Los errores de validación no reflejan el valor introducido. El límite compartido es cinco intentos por correo/IP de conexión y acción en cinco minutos, además de treinta mutaciones por IP/minuto. Reinicio o `X-Forwarded-For` arbitrario no reinician contadores. Una configuración insegura falla para cualquier correo, sin revelar existencia.

## Cliente de navegador

`createSessionApi` incorpora `requestPasswordRecovery` y `resetPassword` usando los tipos generados del contrato v1. Cada operación acepta únicamente su status y objeto exactos: 202 genérico para la solicitud y 200 con CSRF nuevo para el reset. El cliente no interpreta la solicitud como prueba de existencia de cuenta ni el reset como inicio de sesión.

Se validan campos adicionales, longitud del correo (sin una segunda gramática RFC), token hexadecimal exacto y contraseña de al menos 12 caracteres, máximo 72 bytes UTF-8, sin nulos y confirmación idéntica. No se recortan espacios ni se truncan contraseñas. CSRF, cookies de mismo origen, no-store, rechazo de redirecciones y deadline de 15 segundos reutilizan la frontera de sesión.

Una cancelación previa no envía nada. Después de enviar, un fallo de transporte, 5xx o respuesta inválida conserva un resultado incierto; nunca se repite la escritura automáticamente ni se refleja el cuerpo del servidor. Los errores contractuales 4xx son rechazos conocidos. Los datos solo se envían en el cuerpo JSON, no en URL ni almacenamiento del navegador.

`npm test -- --reporter=dot tests/password-api.test.ts tests/session-api.test.ts tests/mfa-api.test.ts` comprueba estos límites, controles negativos, bytes multibyte, cancelación y timeout.

## Pantalla de recuperación

Desde `/access`, «Recuperar contraseña» solicita el correo y devuelve un mensaje genérico. `/recuperar-acceso` consume el enlace una sola vez, tras un bootstrap vigente con CSRF. Una sesión autenticada no puede cambiar otra cuenta desde esa pantalla: se debe cerrar explícitamente y volver a abrir el enlace.

El token solo permanece en memoria. Se retira al enviar, desmontar, cambiar el cliente de API o alcanzar los 60 minutos de inactividad visual. El broker conserva la autoridad sobre la caducidad original del enlace: abrir la página no renueva su vigencia. Contraseña y confirmación se vacían antes de validar/enviar; un error de longitud o coincidencia permite corregirlas sin consumir el token.

Mientras se envía, se impiden clics duplicados y salidas de la pantalla. Un resultado incierto retira el formulario y no ofrece repetir el reset; se indica comprobar el correo o iniciar sesión. Un éxito tampoco inicia sesión, cambia MFA ni modifica permisos. Volver al acceso es una acción explícita.

Las pruebas del fragmento, hook y formulario incluyen StrictMode, bootstrap fallido, API reemplazada, desmontaje, expiración, validación y respuestas tardías. `node scripts/verify-session-auth.mjs integration ui` ejercita PostgreSQL/HTTP, cola y SMTP propios: solicitud genérica, reset real, revocación de sesión anterior, MFA conservado, login posterior y respuesta alterada después de un reset confirmado. Replay y caducidad deben producir exactamente `422/reset_invalid`, una única escritura y estado de credenciales/auditoría intacto; un mensaje genérico no basta como evidencia. Incluye teclado, controles automatizados AA, cuatro anchos, capturas y revisión de consola/red. La revisión independiente y visual se completó; CI del HEAD aislado pasó también la integración real de navegador antes de integrar PR #103.

## Verificación y límites

`node scripts/verify-session-auth.mjs integration` usará PostgreSQL desechable, HTTP real, un worker PHP separado y un SMTP temporal solo en loopback. Los destinatarios serán `@example.invalid`; los mensajes quedarán solo en memoria. Se exigen controles de CSRF/origen, respuestas genéricas, trabajos cifrados con control positivo, throttling, caducidad/replay, revocación de sesiones, MFA conservado, rechazo de identidades revocadas y rollback real si la auditoría falla. Los resultados se registran después de ejecutar, no se presuponen.

La administración auditada de membresías está integrada mediante PR #77. [Alta canónica e invitación](user-onboarding.md) reutiliza este broker y entrega inicial; su integración se rastrea en issue #9. La recuperación tras perder autenticador **y** todos los códigos, soporte temporal, segregación financiera, aceptación global de API/UI, observabilidad/retención y APOLLO-021 siguen pendientes. Un reset de contraseña no prueba recuperación segura de una cuenta comprometida ni sustituye el circuito de verificación del propietario.

Referencias revisadas: [broker y reset de Laravel](https://laravel.com/docs/12.x/passwords), [notificaciones en cola](https://laravel.com/docs/12.x/notifications#queueing-notifications) y [controles de recuperación de OWASP](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html). La implementación se contrasta además con el código instalado del pin aprobado.
