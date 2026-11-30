# Autenticación de sesión — APOLLO-020

Estado: login/sesiones integrado mediante PR #74, enrolamiento backend mediante PR #75, recuperación de contraseña mediante PR #76 y administración backend mediante PR #77. No completa APOLLO-020 ni habilita producción, portales o usuarios reales.

## Diseño y límites

Se reutilizan `Webkul\Security\Models\User`, el guard `web` de Laravel y MFA de la [versión de Filament fijada en Core](../decisions/0026-filament-security-remediation.md). No hay otro almacén de contraseñas, tokens bearer ni autenticación en localStorage. El login valida primero la contraseña y después las membresías/MFA, antes de iniciar una sesión autenticada.

Las sesiones se persisten en PostgreSQL. El cache debe ser `database` o `redis`; MFA requiere locks compartidos para evitar reutilizar códigos. La cookie es HttpOnly/SameSite; Secure y HTTPS son obligatorios al desplegar fuera del laboratorio HTTP local. No se activa «recordarme».

Administrador general y Finanzas requieren MFA. Cualquier otro usuario que ya tenga MFA configurado también debe superarlo. Un perfil privilegiado sin secreto configurado recibe `mfa_enrollment_required` y no obtiene acceso. El enrolamiento backend descrito abajo está integrado; no deben crearse administradores reales hasta verificar también administración e interfaz.

Se usa TOTP con ventana de un intervalo anterior/posterior y códigos de recuperación canónicos de un solo uso. La huella HMAC guardada únicamente en la sesión del servidor vincula usuario, operador, contraseña y secreto MFA. Una contraseña/secreto cambiado, identidad desactivada o ausencia de membresías vigentes invalida la sesión en la siguiente petición; las capacidades siguen evaluándose por membresía en cada solicitud. La sesión tiene límite absoluto de ocho horas, además de la caducidad inactiva del framework.

Cerrar otras sesiones exige la contraseña actual y usa el rehash canónico de Laravel. La sesión actual renueva su huella; las anteriores dejan de ser válidas. No elimina historial ni concede permisos.

El login devuelve `already_authenticated` (409) solo si la sesión Apollo sigue válida. Si el guard conserva una sesión invalidada, el mismo POST la cierra y vuelve a validar las credenciales/MFA, sin exigir un GET previo; el identificador antiguo queda inutilizable. Tras un intento fallido, el cliente debe consultar `GET /session` para obtener el nuevo token CSRF.

## Contrato provisional

| Método y ruta bajo `/api/apollo/v1` | Entrada/resultado |
| --- | --- |
| `GET /session` | `data.authenticated` y `data.csrf_token`; no devuelve identidad privada |
| `POST /session/login` | correo, contraseña y opcionalmente **uno** entre `code` y `recovery_code`; rota sesión al entrar |
| `POST /session/logout` | cierre idempotente y nuevo token CSRF |
| `POST /session/revoke-others` | sesión autenticada y contraseña actual; revoca las otras sesiones |
| `POST /session/mfa/enroll` | correo/contraseña vigentes; devuelve secreto de configuración, caducidad de 300 segundos y CSRF, sin autenticar |
| `POST /session/mfa/confirm` | código TOTP del desafío de esa sesión; activa MFA y devuelve ocho códigos de recuperación una sola vez |

Las mutaciones usan `X-CSRF-TOKEN` obtenido del GET y cookies del mismo origen. Un header Origin presente debe coincidir exactamente con `APOLLO_FRONTEND_ORIGIN` (por defecto `APP_URL`). No hay CORS comodín. El operador procede de configuración, nunca del cliente. Los datos de membresía se consultan mediante los endpoints de identidad existentes.

Credenciales inválidas: 422 genérico; MFA incompleto: 422; enrolamiento obligatorio: 409; sesión ausente/inválida: 401; origen ajeno: 403; CSRF inválido: 419; exceso de intentos: 429 con Retry-After. Los errores de validación mantienen el formato Laravel provisional. APOLLO-022 formalizará contratos y errores transversales.

Hay dos límites compartidos: cinco intentos por correo/IP de conexión durante un minuto y treinta solicitudes de login/revocación por IP durante un minuto. No se confía en X-Forwarded-For arbitrario. Un despliegue con proxy necesitará configurar explícitamente su frontera confiable; no usar un header del cliente como atajo. No se cachean respuestas ni se devuelven trazas o mensajes internos de errores 5xx, aunque Laravel haya renderizado previamente el error.

## Enrolamiento MFA

Inicio requiere contraseña válida y membresía actual del operador configurado. Se rechazan cuentas desactivadas, ajenas/sin membresía y cuentas con MFA ya habilitado con el mismo error genérico. Una sesión ya autenticada debe cerrarse antes de iniciar este recorrido; no permite cambiar o desactivar MFA existente.

El desafío se guarda **cifrado en la sesión del servidor**, ligado al usuario, operador y huella de contraseña/MFA, durante cinco minutos. No se guarda contraseña ni se concede identidad/capacidad. El secreto se entrega únicamente al iniciar, con `no-store`; no aparece en `GET /session`, logs ni auditoría. La interfaz integrada mediante PR #101 lo muestra al propietario para configurar su autenticador, sin servicios externos de QR ni persistencia en localStorage. Caducidad se comprueba al confirmar; el cifrado pendiente desaparece al cerrar/reemplazar la sesión o completar otro login y queda sujeto a la limpieza de sesiones de Laravel.

Confirmación vuelve a consultar identidad/membresía/huella, bloquea la fila canónica y comprueba TOTP con prevención de reutilización. La caducidad se revalida después de obtener los locks, antes de activar, por si el desafío expiró durante la espera. Se guardan secreto cifrado, códigos de recuperación **hasheados y cifrados** y un evento `mfa_enrolled` en una sola transacción. Si falla la auditoría, todo se revierte y no se autentica. Una segunda sesión pendiente no puede sobrescribir el secreto ni duplicar el evento. Después de confirmar se rota la sesión y se concede únicamente el acceso permitido por sus membresías vigentes.

Los ocho códigos solo aparecen en la respuesta de confirmación; no hay endpoint para recuperarlos. Si se pierde esa respuesta, se puede entrar con el autenticador en otro intervalo, pero regeneración/recuperación de cuenta requieren el incremento correspondiente. Repetir confirmación devuelve 409 sin códigos y sin una segunda mutación. El TOTP usado para activar tampoco sirve inmediatamente para un nuevo login.

Inicio: cinco intentos por correo/IP en cinco minutos. Confirmación: cinco intentos por usuario en cinco minutos, compartidos entre sesiones y procesos; una nueva sesión no reinicia el contador. Ambas rutas usan además el límite agregado de treinta mutaciones por IP/minuto. Código incorrecto: 422; desafío ausente/caducado/revocado: `enrollment_invalid` (409); exceso: 429.

`apollo_identity_security_events` pertenece a Identidad: conserva UUID, usuario/actor, operador, evento y momento UTC con desplazamiento explícito; no duplica usuarios ni secretos. No expone endpoints de modificación/borrado. La consulta auditada, permisos de base de datos y política de retención/archivo antes de producción permanecen dentro de administración/observabilidad; esta tabla no certifica por sí sola una auditoría resistente a un administrador de base de datos.

## Pruebas y aislamiento

```powershell
node scripts/verify-session-auth.mjs integration
node scripts/verify-identity.mjs unit
node scripts/verify-identity.mjs quality
node scripts/verify-identity.mjs integration
```

Usar Node de `.node-version`. Ejecutar los runners PostgreSQL secuencialmente en el mismo checkout: crean `.env.testing` con exclusividad y rehúsan sobrescribirlo.

El runner de sesiones usa un contenedor `apollo-session-<uuid>`, la base `apollo_session_test`, credenciales aleatorias y un servidor PHP accesible solo por loopback. No usa datos de Alcega. La fixture exige nombre/base desechables y usuarios sintéticos; contraseñas, códigos y secretos no se imprimen. Solo se limpian el servidor, contenedor y marcador propios. El costo bcrypt reducido es exclusivamente de esta fixture desechable.

La suite HTTP prueba login, cookies, fijación de sesión, CSRF, origen ajeno, campos/tipos inválidos, MFA, exclusión entre código y recuperación, reutilización rechazada, revocación, cambios de contraseña/MFA/membresías, caducidad y límites que sobreviven al reinicio del proceso. La suite del kernel repite las denegaciones por perfil/contexto con y sin caché y añade controles positivos de errores lanzados y ya renderizados para comprobar su redacción.

Enrolamiento añade desafíos de dos sesiones del mismo usuario (sin afirmar paralelismo de dos servidores), pérdida de vigencia/contraseña/membresía, operador ajeno, cierre/cambio de cuenta, almacenamiento cifrado y recuperación única. La conexión PostgreSQL usa `America/Santo_Domingo` durante este recorrido y la prueba compara el instante de auditoría con el reloj de la base, para detectar desplazamientos por fechas sin offset. Un trigger temporal en la base desechable fuerza un fallo real al insertar auditoría y comprueba rollback del secreto sin autenticar. Las fixtures salen con error ante fallos y exigen un marcador positivo; el runner prueba también ese oráculo con un fallo conocido. Los resets de cache delimitan fases de pruebas independientes, después de verificar persistencia de cada contador; no sustituyen los controles de reutilización.

Un lock compartido de la fixture demora una confirmación iniciada antes de la caducidad hasta después de ella. La prueba exige denegación sin activar MFA y confirma que se adquirió/liberó ese lock; una denegación anterior a la espera no puede certificar este caso.

`apps/apollo/session-test-router.php` requiere CLI-server, entorno testing y opt-in explícito. Solo admite las rutas de sesión/identidad, limita el cuerpo a 4096 bytes y devuelve 404 para archivos, panel upstream y API upstream. No es un entrypoint de producción. La suite comprueba también que está desactivado sin el opt-in.

## Trabajo restante

- Las interfaces de enrolamiento y [recuperación de contraseña](password-recovery.md) están integradas mediante PR #101/#103. Recuperación de cuenta con pérdida de todos los factores aprobada en ADR-0021, aún pendiente de implementación y pruebas.
- [Alta canónica e invitación](user-onboarding.md) integrada mediante PR #80/#81 y [consulta de eventos de seguridad](security-event-queries.md) mediante PR #82. Completar soporte temporal; administración auditada y directorio/historial integrados.
- [Interfaz local de login/contexto](session-access-ui.md) con navegador y permisos reales; alta/administración integrada mediante PR #98. Sigue pendiente la aceptación integral negativa de API/UI, no volver a entregar las pantallas ya integradas mediante PR #98/#101/#103.
- Ampliar el contrato OpenAPI inicial integrado mediante PR #83 al añadir rutas; completar endurecimiento del entrypoint/proxy de despliegue y observabilidad en los incrementos correspondientes de M1.

No se certifican aún acceso operativo, aislamiento completo de APOLLO-021, producción ni cierre de M1.
