# Mantenimiento periódico de recuperación MFA

El supervisor del despliegue local inicia una pasada al arrancar y otra un minuto
después de terminar la anterior. Las pasadas no se solapan. No se instala cron,
servicio del sistema ni endpoint HTTP; detener el despliegue retira también este
proceso periódico. Un fallo de pasada se comunica con metadata fija y se vuelve
a intentar después del intervalo normal. No hay reintentos inmediatos ni se
desactiva el mantenimiento silenciosamente. Una retirada de proceso no verificada
sí es terminal: el supervisor retira el resto del entorno y devuelve un error.

Cada pasada abre un proceso PHP nuevo con `identity-maintenance.php`, sin aceptar
argumentos ni operador proporcionado por el usuario. El bootstrap dedicado valida
la configuración privada, el rol de base de datos y la vinculación de instalación
antes de resolver el servicio de Identity. El lanzador verifica además la versión
Git comprometida y la composición autorizada de AureusERP. Las opciones de prueba
son dependencias internas, no campos configurables del descriptor.

La operación reutiliza `MfaRecoveryStore.pruneChallenges`: únicamente pone en
`null` el secreto cifrado de desafíos vencidos o completados del operador actual.
Conserva filas, fechas, revisión, intentos, autorizaciones consumidas, auditoría,
permisos y el bloqueo que obliga a configurar MFA nuevo. Repetirla es seguro y no
regenera autorizaciones ni reactiva factores anteriores.

El proceso tiene un límite de 15 segundos y captura acotada de salida. La consulta
usa límites locales de 10 segundos de ejecución y 5 segundos de espera de bloqueo;
una transacción fallida no deja una limpieza parcial. La parada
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
El pipeline protegido ejecuta `runtime`; las pruebas del supervisor incluyen
cancelación, salida inesperada, fallos de inicio/parada y retirada del entorno.

Este mantenimiento no completa el rescate local del propietario, el soporte
temporal ni los demás criterios de M1.

Ante `identity.maintenance` con estado `unavailable`, revisar la conectividad y
el health privado según el runbook de observabilidad. Si persiste con health sano,
verificar migraciones y permisos del rol dedicado. No conceder privilegios de
administrador ni borrar historial para desbloquearlo. Tras corregir la causa,
la siguiente pasada usa un proceso y binding nuevos.
