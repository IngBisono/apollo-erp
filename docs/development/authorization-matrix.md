# Matriz de autorización administrativa

Incremento de APOLLO-020 (#9), sobre la interfaz MFA de PR #126. No añade roles,
permisos, rutas públicas ni módulos turísticos. Las protecciones de `main` y los
checks requeridos siguen intactos; la evidencia local no sustituye CI.

La suite verifica las cuatro consultas administrativas actuales: directorio,
historial de membresía, eventos de seguridad y estado de recuperación MFA.
También intenta los cuatro comandos: alta de membresía, revisión/revocación,
invitación de usuario y autorización de recuperación MFA.

Reservaciones, Operaciones, Ventas y Finanzas prueban cada operación con su propia
membresía y con la del administrador ajeno: 64 denegaciones HTTP esperadas. Las
peticiones usan sesiones con MFA verificado y CSRF válido. El alta, la revisión y
la invitación solicitan el perfil propio del actor para otra cuenta. La matriz
envía las peticiones negativas sin cabecera de operador y exige `403 access_denied`.
Por separado, repite las consultas autorizadas de Administrador con
`X-Apollo-Operator: operator-b` y exige el mismo resultado. Con esa misma
cabecera, ejecuta los cuatro comandos autorizados y comprueba que se registran
en `operator-a` y que el digest de `operator-b` permanece intacto tras cada
escritura. El digest por operador incluye las concesiones MFA y una consulta
directa verifica el operador de la concesión persistida.
Un usuario de Finanzas recibe además una membresía administrativa mediante el API
real: esa membresía permite consultar el directorio cuando se selecciona, pero
las ocho operaciones siguen denegadas bajo Finanzas. Se revoca después mediante
el mismo API; no se unen capacidades de perfiles simultáneos.

Un técnico temporal con MFA (perfil `technical-support`, con ticket y fin) repite
las ocho operaciones con su propia membresía y con la del administrador, y las
cinco áreas de trabajo: 21 denegaciones HTTP adicionales sin alterar el estado.
Solo puede leer sus propias concesiones en `GET /identity/support`; no obtiene
alcance comercial, financiero ni administrativo.

Un digest antes y después comprueba que las denegaciones no alteran usuarios,
contactos canónicos, membresías, historial, eventos, factores/autorizaciones MFA,
tokens de contraseña ni trabajos. No sale ningún secreto del proceso de estado.
La propia prueba modifica una revisión dentro de una transacción, comprueba que
el digest lo detecta y revierte: no se confía en un oráculo que solo devuelve una
cadena constante. Sesiones y caché se excluyen porque CSRF, autenticación y límites
de intentos sí tienen efectos legítimos en esas tablas.

En el navegador, los cinco perfiles conservan la navegación autorizada y el
alcance actual. Los cuatro perfiles no administrativos repiten las denegaciones
directas, incluidas mutaciones, desde su sesión real. La suite conserva teclado,
axe AA, vistas responsivas, capturas y revisión de red/consola.

```text
node scripts/verify-session-auth.mjs integration administration
node scripts/verify-session-auth.mjs integration contracts
npm --prefix apps/backoffice run build
node scripts/verify-session-auth.mjs integration ui
node scripts/verify-identity.mjs quality
```

Los recursos son los PostgreSQL/HTTP/SMTP desechables del runner de sesiones;
no se usan datos reales, cuentas de negocio ni Travel Easy. No ejecutar dos
integraciones que compartan `.env.testing` al mismo tiempo.

Este incremento no cierra #9 ni M1: soporte temporal, rescate completo del
propietario y aceptación de la segregación financiera siguen siendo requisitos.
La matriz cubre las rutas actuales, no endpoints financieros todavía inexistentes
ni el aislamiento OS/backup/restore de APOLLO-021. Las nuevas rutas deberán añadir
sus propias pruebas y participar en la aceptación final.
