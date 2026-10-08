# Límite de sesión para la futura interfaz de acceso

`apps/backoffice/src/api/session-api.ts` adapta las operaciones existentes de
lectura, login (incluido código MFA o recuperación) y logout. Reutiliza el cliente
y tipos generados de OpenAPI; no modifica el backend ni habilita una pantalla.
No completa APOLLO-020 ni M1.

La primera pantalla local que consume este adaptador se describe en
[session-access-ui.md](session-access-ui.md); tampoco completa la interfaz de identidad.

Antes de exponer una sesión verifica JSON, estado HTTP declarado, campos exactos,
booleano de autenticación y CSRF no vacío. Login exige autenticación verdadera y
logout falsa. Los errores aceptan solamente el sobre y los códigos actuales del
contrato; sus mensajes se sustituyen por texto local seguro, nunca se reflejan
excepciones, cuerpos, motivos de cancelación o datos de credenciales.

Cada llamada se ejecuta una sola vez, con cookies same-origin, sin redirecciones,
sin caché y con límite de 15 segundos/cancelación. Las credenciales y CSRF solo
se reciben como argumentos, sin persistirlos ni registrarlos. Logout no envía
cuerpo. La cancelación previa y CSRF inválido no despachan la operación.

`SessionApiError.uncertain` distingue una escritura cuyo resultado no puede
confirmarse (red, respuesta inválida o fallo 5xx) de un rechazo conocido. La futura
UI debe consultar nuevamente la sesión y pedir una acción explícita; nunca
reenviar automáticamente credenciales. Tras un login fallido debe obtener el
CSRF actual según el contrato. Autenticación no equivale a autorización: contexto,
membresías y capacidades continuarán siendo decisiones del backend.

Verificación: `npm --prefix apps/backoffice test -- tests/session-api.test.ts`.
Incluye sesiones válidas, MFA, logout vacío, errores contractuales, campos extras,
tipos inválidos, respuestas contradictorias, cancelación, timeout y ausencia de
reintentos/reflejo de mensajes privados sintéticos. No sustituye los futuros E2E
de la UI contra PHP/PostgreSQL real, accesibilidad ni revisión visual.
