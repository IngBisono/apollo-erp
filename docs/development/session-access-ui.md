# Acceso interno y contexto autorizado

La ruta local `/access` muestra bootstrap, login, una verificación MFA o un código
de recuperación y cierre de sesión. Consume únicamente el adaptador validado y
los contratos existentes. Autenticarse no concede permisos ni habilita áreas del
ERP por sí solo. El laboratorio de zonas sigue separado en `/`.

## Perfil activo y navegación

Después de autenticar, se consulta la identidad del operador configurado. Si hay
un único perfil se verifica su contexto vigente; si hay varios, el usuario debe
seleccionar uno. Nunca se unen capacidades de distintas membresías. El resumen
del contexto muestra perfil, operador, sucursal y restricción a registros asignados, sin
correo, proveedores, precios ni datos de negocio.

Las áreas visibles provienen solo de capacidades publicadas. Cada botón consulta
de nuevo el acceso al servidor con `X-Apollo-Membership`; no basta ocultar botones.
La respuesta debe coincidir con membresía, área y alcance seleccionados. Si cambia
el alcance, se rechaza la proyección antigua y se requiere actualizar perfiles.
Los perfiles y sus permisos solo permanecen en memoria, nunca en URL ni storage.

Cambiar perfil o actualizar retira inmediatamente el contexto anterior. Un rechazo
o una respuesta no verificable elimina el contexto y muestra un mensaje local
seguro, sin reintentos ni fallback a otro perfil. Logout y reconciliación de sesión
desmontan la navegación y cancelan lecturas. Los resultados tardíos de solicitudes
canceladas no restauran permisos. Cada lectura está limitada a quince segundos.

El resultado de abrir un área es una **proyección de autorización**, no una pantalla
de reservas, ventas o contabilidad simulada. Explica que el módulo turístico aún
no existe. Administración conecta las [consultas de directorio, historial y
seguridad](administration-query-ui.md), de solo lectura y alcance verificado.
Se mantienen tokens semánticos, iconos Lucide y componentes existentes;
no se incorporan dependencias ni fragmentos externos nuevos.
El [cliente de lecturas de identidad](identity-read-client.md) se revisa por separado
de la interfaz, sin cambiar el contrato backend ni su política de autorización.

El hook conserva solo el estado de sesión y mensajes locales. Las credenciales
están en campos no controlados, se borran al enviarse y no se guardan en estado,
storage, logs ni URL. Se admite pegar contraseñas/códigos. Cada operación tiene
un único dueño cancelable; al desmontar/cambiar API se aborta y se ignora cualquier
respuesta antigua, incluso durante el bootstrap doble de React StrictMode.
Durante login/logout, el foco pasa a un estado de progreso fuera de los controles
deshabilitados y del panel ocupado; el resultado devuelve el foco a su destino útil.

Un rechazo conocido refresca la sesión/CSRF antes de permitir otro intento. Un
resultado incierto bloquea el formulario y exige pulsar **Verificar sesión**;
solo consulta, nunca reenvía credenciales ni repite logout automáticamente. Los
roles que requieren MFA siguen validados por PHP, no por el selector del cliente.

## Verificación reproducible

```text
npm --prefix apps/backoffice test
npm --prefix apps/backoffice run verify
node scripts/verify-session-auth.mjs integration ui
```

La última comprobación necesita Docker, PHP/PostgreSQL y Chromium de Playwright
instalados, además del frontend previamente construido. Crea PostgreSQL, cuentas
sintéticas y servidores PHP/Vite en puertos loopback propios; elimina únicamente
sus recursos al finalizar. No usa el servidor abierto por el usuario ni abre
sesiones de cuentas reales.

La documentación API incorpora los estilos comunes. Después de cambiarlos,
ejecutar `npm --prefix tools/api-contracts run generate` y comprobar
`npm --prefix tools/api-contracts run check` antes del build y del push.

Los casos positivos usan cookies, CSRF y MFA reales, sin sustituir respuestas del
backend. Los controles negativos de resultado incierto envían primero el POST
real y solo deforman su respuesta al navegador: la reconciliación debe comprobar
el resultado auténtico, sin repetir la escritura. Se comprueban denegaciones,
recovery de un solo uso, logout sin cuerpo, los cinco perfiles internos, selección
sin unión de permisos, sucursal y asignación, revocación real de membresía y sesión,
denegación directa de áreas ajenas, protocolo cruzado, privacidad, consola/red, teclado,
reflujo y axe AA en 320/768/1024/1440px. Capturas seguras, sin campos de secretos
rellenos ni trazas con cuerpos, quedan en `apps/backoffice/test-results/session-access`.

## Límites

No completa APOLLO-020 ni M1. Faltan interfaces
de alta, enrolamiento y recuperación de contraseña, administración de escritura,
soporte temporal y recuperación de todos los factores, además de las otras áreas
de M1. La prueba automatizada/teclado no certifica por sí sola compatibilidad
completa con lectores de pantalla. No es un entrypoint de producción; sigue
requiriendo el router protegido de pruebas y datos sintéticos.
