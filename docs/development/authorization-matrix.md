# Matriz de autorización administrativa

Incremento de APOLLO-020 (#9) integrado mediante PR #131, sobre la interfaz MFA de
PR #126 y ampliado con soporte temporal en PR #133. No añade roles, permisos,
rutas públicas ni módulos turísticos. Las protecciones de `main` y los checks
requeridos siguen intactos; la evidencia local no sustituye CI.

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

Este incremento no cierra #9 ni M1 por sí solo. El soporte temporal (PR #133) y el
rescate completo del propietario (PR #123/#132) están integrados, y la segregación
financiera se verifica con capacidades y casos sintéticos (sin módulo financiero,
que pertenece a M2/M6). Permanece pendiente la aceptación conjunta humana de #9.
La matriz cubre las rutas actuales, no endpoints financieros todavía inexistentes
ni el aislamiento OS/backup/restore de APOLLO-021. Las nuevas rutas deberán añadir
sus propias pruebas y participar en la aceptación final.

## Perfiles y cobertura

`WorkProfile` define seis perfiles: los cinco internos de ADR-0016 (Administrador
general, Reservaciones, Operaciones, Ventas y Finanzas) y `technical-support`,
perfil temporal de soporte. Existen 26 capacidades, es decir, 6 × 26 = 156 pares
verificados contra una matriz esperada independiente. El paquete adicional
`reservation-payments:v1` solo otorga `reservations.collect_payment` sobre
Reservaciones. `reservations.voucher_settings` es de todo el operador: ni siquiera un
administrador de sucursal la recibe.

| Perfil | Dominio y PostgreSQL | API (socket HTTP real) | Navegador |
| --- | --- | --- | --- |
| Administrador general | 26 capacidades; negativos de operador ajeno, membresía de otro usuario, sucursal y sin sesión/MFA (`unit.php`, `integration.php`) | Consultas autorizadas y escrituras registradas solo en `operator-a`; digest de `operator-b` intacto | Navegación con todas las áreas |
| Reservaciones, Operaciones, Ventas, Finanzas | 156 pares y áreas 5 × 5 (200 solo si es administrador o área propia) | 8 operaciones administrativas × membresía propia y de administrador: `403 access_denied` con digest sin cambios | Denegaciones con sesión real, CSRF y digest; un cruce de área por perfil |
| `technical-support` (temporal) | Mínimo privilegio, sin `finance.refund`; caducidad y revocación | 21 denegaciones adicionales; expiración devuelve 401 | Revocación y caducidad en navegador |

Límites conocidos, sin ampliar M1: el administrador conserva `finance.*` por diseño
(ADR-0016), por lo que no hay prueba de doble control financiero; el navegador
prueba un cruce de área por perfil mientras la matriz 5 × 5 completa corre con el
middleware real en PostgreSQL. La evidencia vive en `tests/identity/` y se ejecuta
en el área `core` del CI hospedado.
