# Respaldo y restauración por operador — APOLLO-021

Estado: implementación y aceptación en desarrollo. No cierra aislamiento ni M1.

El respaldo usa el formato custom de PostgreSQL 16, más los archivos de
`storage/app`. Incluye datos, historial, membresías, secretos MFA cifrados y cola
canónica; no sustituye el snapshot por una lista de tablas seleccionadas.
Configuración, claves y credenciales del control plane se custodian por separado.

La primera entrega del incremento 3 de ADR-0027 aporta el adaptador Linux
x64 y sus pruebas de extracción y publicación en aislamiento. Los comandos de
respaldo y restauración siguen usando el flujo de cuenta única mientras se
integra el adaptador con la exclusión y el recibo SQL de activación offline.

El contrato SQL del recibo admite un vínculo opcional de publicación. La
importación lo registra en la misma transacción, junto con el ID del respaldo
y la huella de la clave de aplicación. Con vínculo, la comprobación de cuenta
única rechaza el recibo. El control solo lo certifica mediante el ID de
restore, el ID del respaldo, el hash del manifiesto y la identidad exacta del
candidato. La certificación es idempotente. La activación conserva su propia
transacción y exige que el recibo ya esté verificado.

El paquete cifra contenido y manifiesto con AES-256-GCM. Una clave aleatoria de
respaldo de 32 bytes pertenece al control plane y no se entrega a HTTP ni workers.
HKDF separa los usos de manifiesto y archivos y liga las claves derivadas al
operador, instalación, base, rol, referencia/huella de clave de aplicación y
revisiones de código/core. La huella no permite reconstruir la clave de aplicación.
Cada archivo tiene un nonce propio; nombres originales y metadata solo aparecen
dentro del manifiesto cifrado. No se incorpora una biblioteca de cifrado externa.

La restauración verifica el paquete completo antes de extraer contenido. Exige
una base de destino vacía, identidad coincidente, clave de aplicación original y
la release compatible indicada. No ejecuta `--clean`, no elimina bases y no
sobrescribe archivos existentes. `pg_restore` convierte el dump a SQL y `psql`
aplica ese SQL y las comprobaciones de vínculo/privilegios dentro de una sola
transacción, con salida inmediata ante un error. Si falla una comprobación, los
cambios de esa transacción no se publican.

Antes de registrar el recibo, la restauración vacía a disco (`fsync`) cada archivo
restaurado, sus directorios y el padre del destino; un fallo de vaciado aborta
antes de cualquier SQL, retira los archivos copiados y no deja candidato
activable. En Windows no se puede hacer `fsync` de un directorio: solo se
vacían los archivos.

La restauración registra un recibo pendiente en la misma transacción SQL y
devuelve `restored-offline` con `snapshot_id` y un `restore_id` único. Antes
de confirmar el recibo, verifica el rol y la huella de la clave con la política
offline y retira el espacio de trabajo privado. El arranque dedicado comprueba
el recibo en PostgreSQL y bloquea HTTP y workers mientras quede pendiente,
incluso si se habilita LOGIN fuera de secuencia.

Cada operación del control relee el descriptor mediante el validador de layout
y exige los mismos valores que al crear el control. Un cambio de instalación,
release, referencia de clave u otro campo rechaza continuar; cambiar únicamente
el formato JSON no altera su identidad. La comprobación no es atómica frente a
un proceso con permiso de reemplazar archivos: la jerarquía debe permanecer
protegida por el control plane. No certifica ACL ni autentica una release nueva.

## Adopción con ventana administrada

El administrador de PostgreSQL aplica `NOLOGIN` al rol dedicado y termina
las sesiones, que sobreviven al cambio de atributo. Sustituye
`apollo_runtime` por el rol de la instalación y ejecuta estas consultas
con la cuenta administradora.

```sql
ALTER ROLE "apollo_runtime" NOLOGIN;
SELECT pg_terminate_backend(pid)
FROM pg_stat_activity
WHERE usename = 'apollo_runtime' AND pid <> pg_backend_pid();
SELECT rolcanlogin FROM pg_roles WHERE rolname = 'apollo_runtime';
SELECT count(*) FROM pg_stat_activity WHERE usename = 'apollo_runtime';
```

Las dos últimas consultas deben devolver `false` y `0`. Conserva la
restricción mientras la adopción se ejecuta o queda pendiente de reanudación.
El control se conecta con su credencial privada existente y verifica el
vínculo de instalación, la política de acceso y la ausencia de sesiones
antes de iniciar, reanudar o atravesar una etapa irreversible.

El administrador del host mantiene el
[cerco de arranque](deployment-lifecycle.md#ventana-administrada-para-la-adopción-linux).
Una vez que el resultado auditado indique adopción certificada o rollback
completo, el administrador de PostgreSQL ejecuta
`ALTER ROLE "<rol_aplicación>" LOGIN;` y comunica el restablecimiento al
administrador del host. El comando de adopción solo levanta el marcador de
admisión que controla.

## Activación offline

1. Mantener el rol runtime en `NOLOGIN`, sin conexiones a la base y con HTTP
   y workers detenidos. Usar el descriptor y el archivo privado del propietario
   de la base, igual que durante la restauración. Usar el `restore_id` devuelto
   por la restauración verificada de este candidato.
2. Ejecutar desde la release compatible y limpia:

   ```powershell
   node scripts/platform/backup/activate.mjs <descriptor-absoluto> <control-absoluto> <restore_id>
   ```

3. Tras recibir `activated-offline` para ese identificador, el operador puede
   habilitar LOGIN con su autoridad de PostgreSQL y seguir el [lifecycle de
   despliegue](deployment-lifecycle.md) para HTTP y workers. La activación
   mantiene el rol en `NOLOGIN` y los procesos detenidos.

Identity elimina todas las sesiones, incluso preautenticadas, los tokens de
restablecimiento de contraseña, los tokens de recordatorio y los códigos de
respaldo MFA. Avanza la revisión de cada recuperación MFA pendiente y borra
el secreto provisional de los desafíos. Preserva el historial de
autorizaciones, las contraseñas, las membresías, los factores TOTP inscritos y
la restricción de las cuentas pendientes. Esas cuentas requieren una nueva
autorización de recuperación mediante el procedimiento de Identity.

Platform mueve todos los trabajos pendientes, reservados y fallidos a
`apollo_platform.restored_job_quarantine`. Los conserva con su estado de
origen y su fila original para revisión por el propietario de la base. La
cola activa y el mecanismo de reintento quedan vacíos. Los lotes se conservan
como metadatos. Para reconciliar un trabajo, el operador comprueba el estado
del efecto externo y obtiene autorización para reemitirlo por el flujo de
negocio vigente. La cuarentena queda fuera de los permisos del runtime y sus
datos se custodian como los del respaldo.

La revocación, la cuarentena y el recibo de auditoría se confirman en una
transacción. `apollo_platform.restore_activations` registra los identificadores,
las fechas, el principal de control de PostgreSQL y los recuentos. Reintentar
el mismo `restore_id` offline conserva el primer resultado y sus recuentos.
Mientras haya un recibo pendiente, la herramienta rechaza nuevos respaldos de
ese candidato.

Ante `backup_unavailable` o `backup_recovery_uncertain`, mantener
`NOLOGIN` y los procesos detenidos. Si la activación perdió la confirmación,
reintentar offline con el mismo `restore_id` y exigir `activated-offline`
antes de continuar. Una restauración con resultado SQL desconocido conserva
los archivos candidatos fuera de servicio y devuelve
`backup_recovery_uncertain`. Un recibo de restauración sin verificación
rechaza la activación.
Si además queda pendiente la limpieza del espacio privado de trabajo, el error
conserva ese código y añade `cleanupRequired: true`, sin exponer rutas ni datos.
Mantener el candidato fuera de servicio y revisar el espacio de trabajo privado
antes de reintentar. El watchdog de restauración reserva tiempo para las fases
de PostgreSQL y solicita a PHP una cancelación cooperativa antes de forzar su
terminación. Una terminación forzosa puede requerir limpieza manual.

El perfil de despliegue actual usa una misma cuenta del sistema operativo para
control y runtime, con roles de PostgreSQL separados. En POSIX, ejecutar la
restauración con la cuenta propietaria de `runtime_root`. Un UID efectivo
distinto se rechaza antes de extraer archivos o inspeccionar la base. Los
archivos y directorios nuevos conservan modos privados `0600` y `0700`,
respectivamente. Los respaldos nuevos omiten `storage/app/private/checkpoints`
antes de recorrer ese subárbol. Una restauración rechaza los paquetes
históricos cuyo manifiesto autenticado incluye ese prefijo por componentes,
incluidas variantes de mayúsculas y minúsculas, antes de extraer o importar.
La validación de nombres también rechaza alias de nombres cortos.

[ADR-0027](../decisions/0027-installation-principals-and-custody.md) exige
regenerar los checkpoints en custodia desde una release verificada al adoptar
el perfil Linux de dos cuentas. El paso interno de retiro requiere admisión
offline y una raíz histórica todavía privada para control. Mueve los
checkpoints por descriptores a una cuarentena privada separada de las
raíces de runtime, custodia y respaldo, comprobada por identidad de
filesystem y relaciones de montaje (mount ID del objeto abierto), no por
cadenas de ruta. El perfil de M1 exige que no haya ningún montaje, visible u
oculto, bajo la cuarentena ni bajo esas raíces: se rechaza la disposición. Un reintento
sincroniza siempre la cuarentena y los padres recorridos. El material de cuarentena queda
excluido de rollback. Ante una colisión el adaptador conserva el destino y
la admisión queda cerrada. El camino interno de árbol nuevo copia los adjuntos
validados de `storage/app` a un candidato privado y publica `storage` por
descriptor, con destino ausente. Ante un corte, un reintento retira por
descriptores el candidato parcial que tiene su registro de propiedad y repite
la importación; un candidato sin registro se rechaza. Si el corte llega tras
publicar `storage`, el reintento del mismo intento reconoce su árbol por el
registro de publicación (dispositivo e inodo) y termina la limpieza. La
importación nunca retira su prueba: deja el recibo
`adoption-storage-<id>.imported` en custodia, y el reintento idempotente del
mismo intento devuelve éxito sin tocar nada. Solo `acknowledgeImport()` retira
el recibo, y el comando de adopción con árbol nuevo (`node scripts/platform/adoption/cli.mjs adopt <descriptor-absoluto> <control-json-privado> <operation-id> <legacy-root-absoluto>` o `--new-tree <legacy-root-absoluto>`)
lo llama únicamente después de certificar principales, unidades, checkpoint y
cachés generadas por el build protegido (`apps/apollo/cache-build.php`) y de
persistir `adoption-certified-<operation_id>.json` en custodia. Ambos caminos de
adopción exigen que `custody_root` y `runtime_root` residan en el mismo montaje
Linux (sin submontajes bajo las raíces protegidas) para publicar `storage` y
`bootstrap-cache` mediante `renameat2(RENAME_NOREPLACE)`, requisito que el
preflight verifica antes de cerrar la admisión. Cuando el
operador necesita conservar el `storage` existente sin copiar adjuntos y
cumple la separación de montajes con `runtime_root` todavía `ctl:ctl` `0700`,
todos los directorios requeridos presentes y `tmp` ya aprovisionado como `rt:rt` `0700`, utiliza la modalidad *in situ*:
`node scripts/platform/adoption/cli.mjs adopt <descriptor-absoluto> <control-json-privado> <operation-id> --in-place <quarantine-absoluto> <backup-root-absoluto>`,
que retira por handles cualquier subárbol histórico hacia `<quarantine-absoluto>`,
graba el diario reversible `adoption-permissions-<id>.json` antes de aplicar
los permisos `ctl:rt`, certifica con `permissions_sha256` y retira el marcador
de retiro tras certificar. Si un proceso se corta tras certificar, durante el
reconocimiento o antes de devolver `adopted-offline`, el reintento con el mismo
comando verifica release, composición de Core y huella viva de fuentes contra
`adoption-cache-build-<id>.json` además de checkpoint, cachés e identidad de
`storage`, completa el reconocimiento sin repetir la transición previa y emite
el handoff terminal. La regeneración escribe en custodia un checkpoint ligado a la
release, al entorno y al vínculo SQL vigente (con exclusión de `LOGIN`, sesiones
y correspondencia de `installation_binding`); ante un archivo staged parcial
que sea prefijo exacto del esperado, lo reconstruye sin tocar `storage`. El publicador de cachés conserva un
directorio parcial bajo custodia, repite la verificación de huellas y reconoce un
resultado íntegro después de un corte; el build protegido genera y valida los
cinco artefactos (`config.php`, `packages.php`, `services.php`, `routes-v7.php`,
`events.php`) bajo `ctl` y la adopción rechaza cualquier caché ausente, sobrante,
alterada o generada para otra release o entorno. Si la transición falla tras
cerrar la admisión, el operador revierte el intento con la misma modalidad
(`rollback ... <legacy-root-absoluto>`, `--new-tree` o `--in-place <quarantine-absoluto> <backup-root-absoluto>`):
bajo el bloqueo de custodia verifica el intento y las pruebas de propiedad de
`runtime_root/storage` (o `adoption-permissions-<id>.json` en `in-place`)
y `runtime_root/bootstrap-cache` (`adoption-cache-build-<id>.json` más
`adoption-cache-<id>.published`), persiste el
diario `custody_root/adoption-rollback-<id>.json` (`0600`) antes de modificar nada, retira
por descriptores `storage` (solo en `new-tree`), `bootstrap-cache` y los artefactos del intento en custodia
(conservando `adoption-attempt-<id>.json`, `adoption-rollback-<id>.json` y, según
la modalidad, `legacy_root` intacto o `storage` con sus permisos originales
restaurados y `<quarantine-absoluto>` excluido del rollback), emite el recibo
`rolled-back-offline` y reabre la admisión; un corte durante el rollback reanuda
desde el diario sin repetir efectos y un nuevo intento requiere un `operation_id`
nuevo. Antes de actualizar el checkout o cambiar el `release_sha` del descriptor
a una release nueva, el operador debe verificar que no quede ningún intento de
adopción pendiente (`admission-closed` ausente): todo intento pendiente debe
completarse (`adopted-offline`) o revertirse (`rolled-back-offline`) con la
misma release fijada que lo inició. No existe reanudación entre versiones; si
se intenta actualizar con un intento pendiente o con un manifiesto de versión
anterior sin pin de workspace `adoption-build-<id>.json` (por ejemplo con
artefactos en `custody/build/bootstrap-cache`), el controlador nuevo rechaza
continuar sin modificar `runtime_root` ni borrar `custody/build` o `custody/tmp`.
Ambas modalidades de adopción y su primer arranque integrado con cuentas
reales (`ctl` y `rt`) y PostgreSQL 16 se verifican en laboratorio
(`units.mjs --adoption-cli` y `--adoption-first-start`);
sigue pendiente únicamente la habilitación final del perfil
(`twoAccountProfileEnabled() === false`).
El fixture de Linux ejerce respaldo, restauración y activación bajo
`runUnderExclusion`, con el adaptador nativo y las cuentas reales `ctl` y `rt`.
La ruta de despliegue espera el binario verificado en
`/usr/lib/apollo/apollo-custody-linux`, bajo autoridad de root.
Windows conserva el perfil de cuenta única.

El restaurador Linux prepara `restore-candidate` y usa `restore-work` dentro
de `custody_root` para extraer el respaldo. El diario consta de tres registros
versionados publicados atómicamente. Conserva el respaldo cifrado original y
su clave hasta resolver el intento. Para reanudar, repite la solicitud con
ese respaldo y el mismo descriptor y directorio de trabajo.

Antes de parar unidades, restore comprueba que el directorio de trabajo sea
`restore-work` de la custodia y que el respaldo exista; una solicitud que falla
ahí no cambia nada ni escribe el marcador. El motivo `restore-offline` se
escribe cuando el intento empieza a escribir en custodia. El intento registra
primero `restore-staging` y después crea `restore-work` y `restore-candidate`.
Si el controlador muere antes de publicar `restore-journal`, repetir la
solicitud elimina ese staging (porque el registro prueba que es del intento
interrumpido) y lo prepara de nuevo. La limpieza usa una sesión propia del
adaptador bajo el mismo bloqueo de custodia, de modo que libera los manejadores
del candidato y la extracción abandonados antes de preparar el nuevo intento.
Un `restore-work` o `restore-candidate`
sin registro se rechaza. Al crear el respaldo, el control rechaza una ruta que
no cabe en las anclas del restore (la ruta más los 23 bytes de
`restore-work/extracted/` no puede superar el límite del adaptador), la profundidad que excede el
límite en dos niveles y un árbol de más de 6633 directorios.

Con las unidades detenidas y bajo el bloqueo de custodia, un intento nuevo
comprueba que `storage/app` esté ausente o conserve el esqueleto vacío
esperado. Si rechaza el destino, retira el marcador temporal que creó ese
intento y el operador puede corregir el destino y elegir otro respaldo. El
control vuelve a comprobar el destino antes del commit SQL al reanudar.

El motivo `restore-offline` se persiste cuando el respaldo se abre (clave y
manifiesto válidos); un respaldo que no abre limpia su staging y deja el
marcador vacío, que la siguiente operación reconcilia. La limpieza del staging
acepta en cada entrada del candidato la forma intermedia del adaptador
(modo `0700`/`0600` con el grupo del padre, antes de copiar los bytes y fijar
`ctl:rt` `2770`/`0660`) o la final, de modo que una muerte o un fallo de escritura a mitad de la copia no
bloquean el reintento. Los temporales `restore-journal-<uuid>` huérfanos se
eliminan bajo el bloqueo, `attempt_id` liga el registro de staging con el
diario y la retirada de la extracción privada usa una sesión del adaptador
propia, de modo que la reanudación recorre tres veces el árbol (extracción
previa, candidato, publicado) y no cuatro.

Tras la activación, `activate` retira el diario: escribe `restore-retired-<id>`
(traza de auditoría con el id del restore, del snapshot y del intento) y
elimina `restore-journal`, `restore-published` y `restore-sql-committed`. La
retirada es idempotente; repetir la activación de un restore ya retirado no
hace nada y un restore nuevo termina una retirada interrumpida. Así, dos
restores consecutivos sobre la misma instalación no requieren limpieza manual.
La activación valida el formato del identificador y comprueba que coincida con
el diario o con un registro de retirada de la instalación antes de cerrar la
admisión. Si la retirada ya está completa y la admisión está abierta (los servicios ya
funcionan), repetirla es una operación nula que no para unidades. Esa decisión
se toma dentro de `runUnderExclusion` (opción `shortcut`), con el bloqueo de
custodia ya tomado y antes de cerrar la admisión o parar nada: dos activaciones
concurrentes del mismo restore no se intercalan, y la que espera (`lockWaitMs`)
encuentra la retirada completa y no hace nada. El plano de control espera
hasta unos cuatro segundos a que desaparezca de `pg_stat_activity` el backend
de un proceso que acaba de terminar (única condición de la política que se
resuelve sola); una conexión que sigue abierta sigue rechazando la operación. Si la
retirada dejó la admisión cerrada, la activación conserva la recuperación. La
raíz del candidato puede quedar `ctl:rt` `0700` entre el cambio de grupo y el de
modo del adaptador; la limpieza del staging reconoce ese estado.
El adaptador espera como máximo 30 s a que el proceso salga tras cerrar su
entrada y se mata si no lo hace.

Al reanudar un commit confirmado, el control coteja el recibo SQL y el
manifiesto autenticado, verifica el árbol por descriptor y completa la
publicación y la sincronización de ambos padres. El recibo y el inodo del
árbol se conservan. Si el resultado es `backup_recovery_uncertain`, el
marcador mantiene la instalación offline para diagnóstico y recuperación.
Una copia solicitada mientras el restore está pendiente de activación se
rechaza y conserva el marcador. La activación explícita con el recibo
certificado ejecuta la revocación de accesos y la cuarentena de colas de #154
antes de reabrir admisión.

El operador debe detener HTTP, workers y otros escritores para mantener una
copia coherente entre base y archivos. El control plane conserva el rol runtime
sin LOGIN y exige que no existan conexiones runtime durante la copia/restauración.
La herramienta no mata sesiones ni detiene servicios ajenos automáticamente.
La API privada de copia y restauración recibe una clave de respaldo desde el
control plane. El comando de activación recibe el recibo y prescinde de esa clave.
Las restauraciones efectuadas por releases anteriores carecen de este recibo.
El manifiesto
admite hasta 4 MiB y 10 000 archivos en total. Los roles, configuración y claves
se provisionan aparte; no se recuperan roles globales desde el dump.
La rotación de claves, migración a otro nombre de base, promoción entre versiones
incompatibles y recuperación productiva necesitan su procedimiento aprobado.

El verificador usa PostgreSQL real, datos sintéticos canónicos y el lifecycle
dedicado. Prueba un destino nuevo, rechazos de operador, clave e integridad,
permisos limitados, revocación de sesiones, tokens y desafíos usados vía HTTP,
entrega de correo nuevo por el worker, cuarentena de los trabajos anteriores,
rollback de la activación, pérdida de confirmación, reintento y retirada de
recursos.
En Windows, los modos de archivo de Node no demuestran separación mediante ACL:
la comprobación de cuentas, permisos de OS y montajes sigue pendiente para la
aceptación completa de aislamiento.

Referencias primarias: [pg_dump](https://www.postgresql.org/docs/16/app-pgdump.html),
[pg_restore](https://www.postgresql.org/docs/16/app-pgrestore.html) y
[crypto de Node 22](https://nodejs.org/docs/latest-v22.x/api/crypto.html).
Los dumps solo se restauran desde el control plane confiable: PostgreSQL advierte
que restaurar un dump puede ejecutar código elegido por su productor.
