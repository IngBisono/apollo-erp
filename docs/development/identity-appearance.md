# Apariencia de Identidad sobre flujos reales

Incremento de APOLLO-023, sin cambiar contratos, permisos ni autenticación. Amplía
el recorrido existente de PostgreSQL/HTTP/navegador; no recrea las pantallas como
maquetas ni sustituye las comprobaciones funcionales de Identidad.

## Matriz observable

`tests/identity/appearance-coverage.mjs` declara checkpoints de acceso, sesión,
activación/recuperación MFA, elección de perfil, directorio/historial/eventos,
editores/revisión de accesos, invitaciones y recuperación de contraseña. La
autorización administrativa de recuperación MFA aporta cinco checkpoints:
formulario, revisión, recibo, resultado incierto y replay. La administración de
soporte temporal aporta cuatro: revisión, revocación, acceso técnico de solo
lectura y acceso técnico expirado. Con 47 checkpoints, dos temas y cuatro anchos
(320/768/1024/1440 px), se esperan 376 variantes.
La matriz incluye espera y rechazo conocido cuando existen en esos recorridos.

La aplicación permanece en modo Sistema. El navegador cambia su preferencia
de color y se comprueba la respuesta del listener real. Se restauran tamaño,
preferencia y desplazamiento; el helper no cambia el foco ni escribe preferencias
en almacenamiento. Los límites de tiempo de producción permanecen vigentes.

En cada variante se ejecutan axe AA, desbordamiento horizontal y nombres
accesibles. El recorrido conserva teclado, consola/red, HTTP real, CSRF,
revocación, consumo único y reconciliación. Un observador comprueba que cambiar
apariencia no despache escrituras adicionales y exige haber detectado las
mutaciones reales del recorrido como control positivo. Los estados pendientes
deben seguir siendo el mismo estado antes y después de cada captura.

La cobertura se calcula de variantes realmente observadas. Un checkpoint o
variante ausente, desconocido o repetido impide certificarla; un contador esperado
copiado no equivale a ejecutar la matriz. El manifiesto final solo contiene claves
de estado, temas, tamaños y cantidad observada, sin cuentas, cookies o tokens.

## Privacidad y ejecución

Las capturas amplias ocultan entradas de texto, contraseñas, autorizaciones,
claves y códigos MFA. Se conserva la evaluación accesible del DOM real antes de
enmascarar la imagen. Los datos son sintéticos y las conexiones de BD/HTTP/SMTP
pertenecen a la fixture desechable, nunca a cuentas del negocio.

Después del setup local documentado y del build del backoffice, desde la raíz:

```text
node --test tests/identity/appearance-coverage.test.mjs
node scripts/verify-design-catalog.mjs quality
node scripts/verify-session-auth.mjs integration ui
```

El último comando necesita Docker/PostgreSQL, PHP/core y Chromium locales. El
runner conserva su guard de `.env.testing`, servidor/puertos propios y limpieza.
En el CI hospedado (ADR-0025), `core-http` comprueba la cobertura de la matriz y `browser` ejecuta las capturas. El filtro local de Identidad incluye ambas comprobaciones.
Las capturas y `coverage.json` se guardan por ejecución bajo
`apps/backoffice/test-results-identity/`, ignorado por Git y separado de las otras
suites para preservar su evidencia.

## Límite de aceptación

La evidencia corresponde a las pantallas presentes en el candidato probado,
incluidas las de soporte temporal. Para cerrar #9, #12 o M1 siguen siendo
necesarios la revisión del candidato final, los controles del CI hospedado y el
recorrido combinado aprobado.
