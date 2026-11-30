# Mantenimiento periódico de recuperación MFA

El supervisor del despliegue local inicia una pasada al arrancar y otra un minuto
después de terminar la anterior. Las pasadas no se solapan. No se instala cron,
servicio del sistema ni endpoint HTTP; detener el despliegue retira también este
proceso periódico. Un fallo transitorio se comunica con metadata fija y se vuelve
a intentar después del intervalo normal. No hay reintentos inmediatos ni se
desactiva el mantenimiento silenciosamente. Una retirada de proceso no verificada
sí es terminal: el supervisor retira el resto del entorno y devuelve un error.
Un `release_sha` distinto también es terminal. El supervisor retira el entorno
y devuelve `maintenance_release_mismatch` para que el siguiente arranque vuelva
a verificar el despliegue.

Cada pasada abre un proceso PHP nuevo con `identity-maintenance.php`, sin aceptar
argumentos ni operador proporcionado por el usuario. El bootstrap dedicado valida
la configuración privada, el rol de base de datos y la vinculación de instalación
antes de resolver el servicio de Identity. El despliegue verifica la versión Git
comprometida y la composición autorizada de AureusERP antes de arrancar.
En cada pasada, el mantenimiento rechaza cualquier descriptor cuyo `release_sha`
no coincida con el verificado y solo ejecuta el PHP fijo si coincide.
Las opciones de prueba son dependencias
internas, no campos configurables del descriptor.

La operación reutiliza `MfaRecoveryStore.pruneChallenges`: únicamente pone en
`null` el secreto cifrado de desafíos vencidos o completados del operador actual.
Conserva filas, fechas, revisión, intentos, autorizaciones consumidas, auditoría,
permisos y el bloqueo que obliga a configurar MFA nuevo. Repetirla es seguro y no
regenera autorizaciones ni reactiva factores anteriores.

El proceso tiene un límite de 15 segundos y captura acotada de salida. Antes del
bootstrap, el CLI fija `PGCONNECT_TIMEOUT=5` y `PGOPTIONS` con 10 segundos de
ejecución y 5 segundos de espera de bloqueo. Estos límites se envían al abrir la
conexión mediante libpq: cubren también la consulta inicial del binding, no solo
la transacción de limpieza. No son opciones editables ni se heredan del host.
Se aplican únicamente al proceso de mantenimiento; no cambian roles ni la
configuración global de PostgreSQL. Una transacción fallida no deja una limpieza parcial. La parada
espera el cierre del proceso propio; nunca registra excepciones, tokens, rutas
privadas o consultas SQL. No ejecuta comandos Artisan arbitrarios. Las garantías
de parada cubren el proceso PHP fijo, que no crea procesos descendientes; no es un
ejecutor general de programas ni promete limpieza ante muerte forzosa del host.

## Verificación

```text
node scripts/verify-identity-maintenance.mjs unit
node scripts/verify-identity-maintenance.mjs quality
node scripts/verify-identity-maintenance.mjs integration
node scripts/verify-identity-maintenance.mjs runtime
```

`integration` permite revisar el CLI real antes del commit en una base desechable;
no certifica la versión instalada. `runtime` exige un checkout comprometido limpio,
usa el lanzador real en dos ciclos PHP y comprueba el rechazo de un descriptor
que no coincide con el binding inmutable de esa base sintética. Ambos verifican la frontera exacta de caducidad,
conservación del contexto ajeno y de todos los campos distintos al secreto.
[La validación local](local-validation.md) incluye ambos modos y ejecuta `runtime`
sobre el commit final. Las pruebas del supervisor incluyen
cancelación, salida inesperada, fallos de inicio/parada y retirada del entorno.
La espera de los dos ciclos tiene un límite propio de 40 segundos y retira el
runner incluso ante fallos persistentes, antes de liberar la base desechable.
Ambos modos bloquean el binding con una conexión propia y comprueban que el CLI
sale por el timeout de PostgreSQL, sin matar PHP ni modificar los secretos.

Referencia: [variables de entorno de libpq](https://www.postgresql.org/docs/16/libpq-envars.html).

La migración de limpieza añade índices parciales de vencimiento y de completados
que solo contienen filas con secreto todavía presente. Las filas ya limpiadas
siguen en el historial, pero no agrandan esos índices ni su búsqueda periódica.
No cambia la consulta canónica, los datos, el ámbito de operador ni el límite SQL.
`down` elimina únicamente los dos índices nuevos; no borra historial.
La regresión usa 50 000 desafíos históricos ya limpiados y `EXPLAIN ANALYZE` sobre
la consulta canónica real, dentro de una transacción que siempre revierte. Exige
un índice parcial y menos de 200 accesos a bloques, rechaza el mismo control sin
los índices y vuelve a aprobar después de reaplicar la migración. No fuerza el
planificador ni toma una medición de tiempo de pared como prueba de escalabilidad.

Este mantenimiento no completa el rescate local del propietario, el soporte
temporal ni los demás criterios de M1.

Ante `identity.maintenance` con estado `unavailable`, revisar la conectividad y
el health privado según el runbook de observabilidad. Si persiste con health sano,
verificar migraciones y permisos del rol dedicado. No conceder privilegios de
administrador ni borrar historial para desbloquearlo. Tras corregir la causa,
la siguiente pasada usa un proceso y binding nuevos.
