# Respaldo y restauración por operador — APOLLO-021

Estado: implementación y aceptación en desarrollo. No cierra aislamiento ni M1.

El respaldo usa el formato custom de PostgreSQL 16, más los archivos de
`storage/app`. Incluye datos, historial, membresías, secretos MFA cifrados y cola
canónica; no sustituye el snapshot por una lista de tablas seleccionadas.
Configuración, claves y credenciales del control plane se custodian por separado.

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

Las funciones de control devuelven `restored-offline`; nunca habilitan LOGIN ni
inician HTTP o workers. Antes de emitir ese resultado, vuelven a inspeccionar
la identidad con la política offline y comparan rol y huella de clave con los
valores usados para autenticar el respaldo. Un cambio o fallo de inspección
posterior al commit conserva el candidato y devuelve `backup_recovery_uncertain`.
Esta comprobación no constituye una autorización de activación ni sustituye la
revocación y conciliación de los módulos propietarios.

Cada operación del control relee el descriptor mediante el validador de layout
y exige los mismos valores que al crear el control. Un cambio de instalación,
release, referencia de clave u otro campo rechaza continuar; cambiar únicamente
el formato JSON no altera su identidad. La comprobación no es atómica frente a
un proceso con permiso de reemplazar archivos: la jerarquía debe permanecer
protegida por el control plane. No certifica ACL ni autentica una release nueva.

Restaurar una copia también recupera sesiones, tokens,
recuperaciones MFA y trabajos antiguos: antes de activar una recuperación real
se requiere conciliación por los módulos propietarios y revocación de accesos
obsoletos. Ese procedimiento de activación sigue pendiente. Una restauración
con resultado SQL desconocido conserva los archivos candidatos fuera de servicio
y devuelve `backup_recovery_uncertain`; no asume que hubo rollback.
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
respectivamente. [ADR-0027](../decisions/0027-installation-principals-and-custody.md)
define el perfil pendiente de implementación: dos cuentas por instalación en
Linux, recorrido de origen y extracción anclados a objetos abiertos, preparación
privada antes de publicar, exclusión de checkpoints en respaldos nuevos y
rechazo de paquetes históricos que los contengan. En Windows exige
verificación estructural de DACL por objeto y conserva el límite de cuenta única.

El operador debe detener HTTP, workers y otros escritores para mantener una
copia coherente entre base y archivos. El control plane conserva el rol runtime
sin LOGIN y exige que no existan conexiones runtime durante la copia/restauración.
La herramienta no mata sesiones ni detiene servicios ajenos automáticamente.
La API privada recibe una clave de respaldo desde el control plane; todavía no
incluye un comando público ni un cargador de claves del propietario. El manifiesto
admite hasta 4 MiB y 10 000 archivos en total. Los roles, configuración y claves
se provisionan aparte; no se recuperan roles globales desde el dump.
La rotación de claves, migración a otro nombre de base, promoción entre versiones
incompatibles y recuperación productiva necesitan su procedimiento aprobado.

La aceptación requiere PostgreSQL real y datos sintéticos canónicos, recuperación
en un destino nuevo, controles negativos de operador/clave/integridad, permisos
limitados y retirada de recursos. Las pruebas unitarias del paquete por sí solas
no prueban recuperación de la instalación ni el aislamiento de OS.
En Windows, los modos de archivo de Node no demuestran separación mediante ACL:
la comprobación de cuentas, permisos de OS y montajes sigue pendiente para la
aceptación completa de aislamiento.

Referencias primarias: [pg_dump](https://www.postgresql.org/docs/16/app-pgdump.html),
[pg_restore](https://www.postgresql.org/docs/16/app-pgrestore.html) y
[crypto de Node 22](https://nodejs.org/docs/latest-v22.x/api/crypto.html).
Los dumps solo se restauran desde el control plane confiable: PostgreSQL advierte
que restaurar un dump puede ejecutar código elegido por su productor.
