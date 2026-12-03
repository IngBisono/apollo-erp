# Aislamiento de API, sesiones y colas entre instalaciones

La regresión B1–B3 de APOLLO-021 (#10) prueba el modelo de instalación dedicada
de la [estrategia de tenancy](../decisions/0003-tenancy-strategy.md). Ejecutarla
desde la raíz de un commit local limpio con Node, PHP con PDO PostgreSQL,
la composición Core preparada y Docker con la imagen `postgres:16`.
El lanzador verifica el commit antes de migrar y arrancar cada instalación.

```powershell
node tests/isolation/api.mjs
```

La suite usa dos descriptores, runtimes y servidores HTTP en loopback, cada
uno con un contenedor PostgreSQL, base, rol, contraseña, clave y nombre de
cookie propios. Siembra usuarios canónicos con perfiles, identificadores y
credenciales sintéticos. El fixture común en `tests/isolation/fixture.mjs`
expone el descriptor, la siembra, el arranque HTTP y de worker, el buzón
local, las consultas de control y el digest.

## API y sesiones

El catálogo de casos debe coincidir con el inventario Laravel de cada
instalación, el mismo que usa el control del contrato OpenAPI. Cada operación
tiene un control positivo local y un negativo en ambos sentidos. Los negativos
comparan el estado HTTP y el cuerpo con los de un identificador, credencial
o contexto inexistente. Cuando una respuesta pública genera un CSRF nuevo,
la comparación exige una sesión anónima y un token fresco. Las rutas que
aceptan identificadores prueban el acceso con una sesión válida del destino.
Para la solicitud de recuperación, la respuesta pública es 202 en ambos casos
y el digest comprueba que el intento no encola correo ni emite tokens.

El fixture verifica los nombres de cookie emitidos por HTTP y compara las
huellas de las claves que usa el cifrador de cada runtime. Los controles de
sesión de B1 comprueban el rechazo de cookies ajenas bajo el nombre que lee
el destino, incluso cuando las sella el propio destino. Los controles de
reseteo y autorización MFA usan cuentas existentes y credenciales locales
cuando corresponden. Luego cada instalación usa su propio token o autorización.

B2 también prueba CSRF ajeno con una sesión autenticada válida del destino.
La petición de cierre se rechaza y esa misma sesión admite su CSRF propio.
En recuperación MFA, la confirmación de un contexto de sesión ajeno llega al
control del desafío con CSRF válido del destino. Debe devolver
`enrollment_invalid` sin gastar intentos ni modificar los desafíos o las
sesiones pendientes. Cada instalación confirma luego su propio desafío.
El control de código incorrecto sobre un desafío local excluye valores de
la ventana TOTP del destino y comprueba por separado el gasto de intentos.

Los digests cubren filas canónicas, membresías, auditoría, factores,
autorizaciones, desafíos persistidos, tokens, colas, sesiones autenticadas y
las sesiones pendientes que intervienen en la confirmación. En el lado que
recibe peticiones HTTP se excluyen la caché de límites, los bloqueos de
caché, las demás sesiones anónimas y el reloj de actividad de las sesiones.
El lado sin peticiones HTTP conserva todas sus filas. Solo el control de código incorrecto
excluye el contador de intentos en el lado donde se espera el incremento,
que se comprueba directamente. La prueba reinicia el presupuesto de rate
limit entre casos independientes. Los controles SQL usan las credenciales reales del rol
runtime contra los puertos publicados de PostgreSQL que usan los runtimes.
Se exige que el servidor propio rechace una contraseña incorrecta y que el
servidor ajeno rechace las credenciales válidas en su instalación de origen.

## Colas y workers

Cada instalación conserva un trabajo fallido de recuperación, producido
mediante un fallo SMTP real en loopback, y un trabajo canónico pendiente.
El worker de cada lado entrega su propio correo y deja intactos la cola
activa, la cola de fallidos y el buzón del otro lado. Durante el control
de configuración cruzada, el descriptor mantiene la identidad local y
apunta a la base ajena con las credenciales válidas de esa base. El
arranque debe fallar y ambos estados y buzones deben quedar intactos. La
prueba restaura los archivos del fixture antes de arrancar el worker local.

Antes del arranque, la prueba comprueba que el rol de la base ajena es
alcanzable con la configuración reescrita. El rechazo debe ser
`worker_binding_rejected` (código de salida 3 del worker, con mensaje
saneado), distinto del genérico `worker_start_failed`.

Límite conocido: `DatabaseBinding::assert` agrupa dentro de un único
rechazo todos los fallos posteriores a la conexión (discrepancia de
operador o de instalación, privilegios del rol, receta de restauración
pendiente e incluso una consulta que falle). Por eso `worker_binding_rejected`
indica que la base fue alcanzable y no superó la vinculación, no cuál de
esas comprobaciones fue la causa. La granularidad no se cambia en APOLLO-021.

El job Core ejecuta la suite en Linux con PostgreSQL de Docker. Puede
ejecutarse desde Windows con PHP nativo y Docker en modo de contenedores
Linux. La custodia de claves y el aislamiento de archivos por usuarios del
sistema operativo tienen criterios propios en APOLLO-021.
