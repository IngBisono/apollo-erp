# Autenticación de sesión — APOLLO-020

Estado: incremento backend probado localmente, en revisión para integración. No completa APOLLO-020 ni habilita producción, portales o usuarios reales.

## Diseño y límites

Se reutilizan `Webkul\Security\Models\User`, el guard `web` de Laravel y MFA de Filament v5.8.3. No hay otro almacén de contraseñas, tokens bearer ni autenticación en localStorage. El login valida primero la contraseña y después las membresías/MFA, antes de iniciar una sesión autenticada.

Las sesiones se persisten en PostgreSQL. El cache debe ser `database` o `redis`; MFA requiere locks compartidos para evitar reutilizar códigos. La cookie es HttpOnly/SameSite; Secure y HTTPS son obligatorios al desplegar fuera del laboratorio HTTP local. No se activa «recordarme».

Administrador general y Finanzas requieren MFA. Cualquier otro usuario que ya tenga MFA configurado también debe superarlo. Un perfil privilegiado sin secreto configurado recibe `mfa_enrollment_required` y no obtiene acceso. Este incremento **no proporciona aún el enrolamiento**; no debe usarse para crear administradores reales hasta implementar ese recorrido.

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

Las mutaciones usan `X-CSRF-TOKEN` obtenido del GET y cookies del mismo origen. Un header Origin presente debe coincidir exactamente con `APOLLO_FRONTEND_ORIGIN` (por defecto `APP_URL`). No hay CORS comodín. El operador procede de configuración, nunca del cliente. Los datos de membresía se consultan mediante los endpoints de identidad existentes.

Credenciales inválidas: 422 genérico; MFA incompleto: 422; enrolamiento obligatorio: 409; sesión ausente/inválida: 401; origen ajeno: 403; CSRF inválido: 419; exceso de intentos: 429 con Retry-After. Los errores de validación mantienen el formato Laravel provisional. APOLLO-022 formalizará contratos y errores transversales.

Hay dos límites compartidos: cinco intentos por correo/IP de conexión durante un minuto y treinta solicitudes de login/revocación por IP durante un minuto. No se confía en X-Forwarded-For arbitrario. Un despliegue con proxy necesitará configurar explícitamente su frontera confiable; no usar un header del cliente como atajo. No se cachean respuestas ni se devuelven trazas o mensajes internos de errores 5xx, aunque Laravel haya renderizado previamente el error.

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

`apps/apollo/session-test-router.php` requiere CLI-server, entorno testing y opt-in explícito. Solo admite las rutas de sesión/identidad, limita el cuerpo a 4096 bytes y devuelve 404 para archivos, panel upstream y API upstream. No es un entrypoint de producción. La suite comprueba también que está desactivado sin el opt-in.

## Trabajo restante

- Enrolamiento MFA seguro y recuperación de contraseña/cuenta, con pruebas de abuso.
- Administración auditada de membresías/paquetes y eventos de seguridad, sin autoelevación.
- Interfaz de login/contexto y recorrido E2E de navegador, accesibilidad y revisión visual.
- Contrato OpenAPI formal, endurecimiento del entrypoint/proxy de despliegue y observabilidad en los incrementos correspondientes de M1.

No se certifican aún acceso operativo, aislamiento completo de APOLLO-021, producción ni cierre de M1.
