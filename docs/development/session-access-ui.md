# Acceso interno: primer incremento de interfaz

La ruta local `/access` muestra bootstrap, login, una verificación MFA o un código
de recuperación y cierre de sesión. Consume únicamente el adaptador validado y
los contratos existentes. Autenticarse no concede permisos ni habilita áreas del
ERP. El laboratorio de zonas sigue separado en `/`.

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
recovery de un solo uso, logout sin cuerpo, privacidad, consola/red, teclado,
reflujo y axe AA en 320/768/1024/1440px. Capturas seguras, sin campos de secretos
rellenos ni trazas con cuerpos, quedan en `apps/backoffice/test-results/session-access`.

## Límites

No completa APOLLO-020 ni M1. Faltan el contexto/navegación autorizada, interfaces
de alta, enrolamiento y recuperación de contraseña, administración/historial,
soporte temporal y recuperación de todos los factores, además de las otras áreas
de M1. La prueba automatizada/teclado no certifica por sí sola compatibilidad
completa con lectores de pantalla. No es un entrypoint de producción; sigue
requiriendo el router protegido de pruebas y datos sintéticos.
