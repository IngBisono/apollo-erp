# ADR-0027: Principales por instalación y custodia del respaldo

- Estado: decisión aprobada; implementación pendiente
- Fecha: 2026-12-02
- Decisor: mantenedor (Javier)
- Referencia: issue #10 (brecha B4); complementa ADR-0003 y ADR-0015

## Contexto

ADR-0003 fija una instalación dedicada por operador y ADR-0015 deja abierto el
destino de hosting. El código actual prueba la topología lógica (raíces
disjuntas, claves, roles SQL), pero no principales del sistema operativo. El
análisis de B4 encontró los siguientes problemas.

1. **HTTP y worker heredan el UID del supervisor.** `lifecycle/http.mjs` y
   `lifecycle/worker.mjs` llaman a `spawn` sin `uid` ni `gid`. No existe frontera
   entre runtime y control dentro de una instalación. El runtime puede leer el
   JSON de credenciales del control y cualquier clave de respaldo que se guarde
   con el mismo UID, y puede sobrescribir `.env.apollo` y el descriptor.
2. **Los checkpoints con configuración sensible viven en
   `storage/app/private/checkpoints`** (`lifecycle/deploy.mjs`), legibles y
   escribibles por el runtime, y además entran en el respaldo.
3. **La restauración usa modos fijos** `0700`/`0600` (`backup/files.mjs`). Con
   cuentas separadas, el runtime no podría leer los archivos restaurados.

Además, `regularPath` solo comprueba `lstat` y `realpath`, no propietario,
modo ni ACL, y el descriptor no declara principales. El criterio de #10 exige
demostrar con identidades reales: acceso propio a storage, entorno y caché;
denegación cruzada hacia la instalación vecina; denegación al runtime de las
credenciales del control y de la clave del respaldo; y que el control respalda
y restaura.

## Decisión

Por instalación existen **dos principales del sistema operativo**:

- **Control** (`ctl`): ejecuta deploy, backup, restore y verificadores. Es dueño
  de la configuración y de los secretos.
- **Runtime** (`rt`): ejecuta HTTP y worker. Lee su configuración, escribe solo
  en `storage`, la caché de datos y su temporal privado, y carece de acceso a
  los secretos del control.

En **Linux** son dos cuentas de sistema reales por instalación, probadas en CI.
En **Windows** el perfil de desarrollo sigue con una sola cuenta, porque Node no
permite cambiar de UID en `spawn` en Windows; se añade una verificación de DACL
por SID y el límite queda documentado. Las unidades de servicio de producción,
el hosting y la orquestación quedan fuera de M1 (ADR-0015).

## Alternativas descartadas

| Alternativa | Por qué se descarta |
| --- | --- |
| Una cuenta por instalación, con secretos efímeros fuera del disco | Un runtime comprometido, con el mismo UID, lee `/proc/<pid>/environ` y `mem` del control y captura la clave durante el respaldo, y puede reescribir `.env.apollo`. Solo protegería el secreto en reposo y no cumple la denegación al runtime. |
| Contenedor o montaje por instalación | Introduce Docker o Podman, imagen, SBOM y supervisión como dependencia de M1, no cubre Windows y exige elegir el destino de producción, lo que reabriría ADR-0015. Los volúmenes seguirían necesitando UID por instalación. |
| Cuentas separadas reales también en Windows | Requiere credenciales o un servicio para lanzar otra cuenta y pruebas de acceso efectivo con usuarios locales. Amplía M1; queda como evolución futura. |

## Contrato

### Descriptor

El descriptor declara, por instalación, un bloque `principals`:

- Linux: `control: {user, uid, group, gid}`, `runtime: {user, uid, group, gid}`
  y `shared_group`. Cada instalación tiene dos UID y dos GID distintos, todos
  distintos de cero y de los de cualquier otra instalación. El grupo
  `shared_group` es el primario de `rt` y el único suplementario de `ctl`.
  Sus únicos miembros efectivos son `ctl` y `rt`, contando tanto pertenencia
  primaria como suplementaria. El grupo primario de `ctl` es exclusivo de esa
  cuenta. Los grupos de instalaciones distintas tienen miembros disjuntos.
- Windows: `control: {sid}` y `runtime: {sid}` (puede coincidir en el perfil de
  cuenta única; se declara explícitamente).
- El verificador reutiliza `assertPhysicalPath` para el layout y coteja nombres,
  IDs y membresías con usuarios y grupos reales del sistema (NSS) y con las
  credenciales del proceso de control. Un dato ausente, ambiguo, compartido o
  distinto del declarado impide operar.

### Propiedad y modos (Linux)

| Ruta | Propietario | Modo | Acceso de `rt` |
| --- | --- | --- | --- |
| `runtime_root` | `ctl:rt` | `0750` | recorrer |
| `environment/` | `ctl:rt` | `0750` | leer |
| `environment/.env.apollo` | `ctl:rt` | `0640` | leer, no modificar |
| `storage/`, `cache/` de datos | `ctl:rt` | `2770` (setgid) | leer y escribir |
| Descendientes de datos compartidos | productor (`ctl` o `rt`), grupo `rt` | directorios `2770`, archivos regulares `0660` | leer y escribir |
| `bootstrap-cache/`, artefactos verificados de release y sus descendientes | `ctl:rt` | directorios `0750`, archivos `0640` | leer, no modificar |
| `runtime_root/tmp/` y sus descendientes | `rt:rt` | directorios `0700`, archivos `0600` | leer y escribir |
| Checkout y dependencias, sin datos privados | `ctl:ctl` | directorios y ejecutables `0755`, demás archivos `0644` | solo lectura |
| directorio de custodia `custody_root` | `ctl:ctl` | `0700` | ninguno |
| Descendientes de custodia, incluido el temporal del control | `ctl:ctl` | directorios `0700`, archivos `0600` | ninguno |

`rt` en la columna de grupo designa el GID de `shared_group`. Se comprueban
propietarios, modos y ACL de acceso efectivas y por defecto de raíces,
descendientes y ancestros aplicables. Se rechazan ACL extendidas o por defecto
en los árboles dedicados y ancestros que permitan a terceros sustituir un
componente. Ningún padre de código, configuración, caché ejecutable o custodia
puede ser escribible por `rt`. `custody_root` está fuera de `runtime_root` y del
repositorio. Guarda descriptor, credenciales de control, clave de respaldo y
checkpoints con acceso exclusivo de `ctl` entre cuentas sin privilegios.

HTTP, worker y consolas de runtime usan `umask 0007` para crear datos
compartidos; los productores solicitan `0770` para directorios (setgid heredado)
y `0660` para archivos, incluso si su valor por defecto era más restrictivo.
Para temporales privados solicitan explícitamente `0700` y `0600`.
Supervisor, deploy, migración, backup y restore usan `umask 0077`. Las fases
dedicadas de build de código y de generación de caché ejecutable usan
`0022` y `0027` respectivamente, sin crear datos de custodia en esas fases.
Para publicaciones que requieren otro modo, `ctl` lo aplica expresamente
sobre objetos abiertos antes de publicarlos.

### Cachés ejecutables y consolas (Linux)

Los cinco `APP_*_CACHE` de Laravel (`config.php`, `packages.php`,
`services.php`, `routes-v7.php` y `events.php`) apuntan exclusivamente a
`runtime_root/bootstrap-cache/`. `ctl` prepara en privado los manifiestos que
Laravel necesita para arrancar y publica cada generación verificada. `rt`
no genera esos manifiestos, ni siquiera cuando falta alguno. La ausencia
de un artefacto requerido detiene el arranque sin fallback a `cache/`,
`storage/` o al temporal de `rt`. La misma frontera se aplica a cualquier
otro PHP generado que consuma `ctl`, incluidas vistas compiladas si las
hubiera. Los recibos y artefactos de release que usa el control también
se publican bajo un padre protegido.

| Operación de lifecycle | Identidad y entradas |
| --- | --- |
| `apollo:about` antes de migrar y después de rollback, y `apollo:observe` en ambas variantes | `rt` con rol SQL runtime. Pueden arrancar Laravel y alcanzar datos modificables por `rt`. El control consume solo el resultado validado, sin cargar código ni recibir credenciales del hijo. La migración comprueba por su cuenta el vínculo y el rol SQL autorizado. |
| `migrate.php` | `ctl` con el rol SQL de aprovisionamiento y JSON de custodia. Arranque aislado con autoload, configuración y migraciones de la release verificada; sin bootstrap de los proveedores runtime ni cachés de Laravel. |
| `config:cache` y generación de manifiestos | `ctl`, con credenciales SQL runtime cuando haga falta. Solo código, configuración y ejecutables protegidos. El bootstrap de construcción usa almacenamiento de trabajo protegido y omite cualquier carga de artefactos de los árboles de datos de `rt`. El resultado contiene las rutas finales y se verifica antes de publicarlo. |
| Checkpoint, `config:clear` y rollback de descriptor/caché | `ctl`. El checkpoint procede de custodia y de la caché ejecutable protegida. `config:clear` retira únicamente el archivo fijo del árbol protegido, sin arrancar Laravel. Rollback repone artefactos de custodia en ese árbol y delega la comprobación final a `apollo:about` bajo `rt`. |

Cualquier consola adicional que lea artefactos modificables por `rt` se ejecuta
como `rt`, sin credenciales del control. La identidad y la lista fija de
comandos se determinan antes de ejecutar PHP.

### Lanzamiento y verificación de identidad (Linux)

Un aprovisionador de confianza, ejecutado como `root` o mediante `sudo`,
prepara las cuentas, el registro de arranque, el socket y el subárbol cgroup
v2 de cada instalación. Termina sin atender peticiones. Binario del
supervisor, cargador, bibliotecas, configuración de carga y registro se
resuelven desde rutas y ancestros administrados por `root`, fuera del checkout
y de los árboles escribibles por `ctl` o `rt`. El primer `exec` usa entorno
limpio y rutas absolutas. El supervisor carga el registro antes de aceptar
conexiones y usa descriptores del subárbol provisionado.

Antes de aceptar peticiones, cada supervisor efímero adopta un UID/GID de
servicio no cero y exclusivo de su instalación, sin grupos suplementarios y
con `no_new_privs`. Los conjuntos efectivo, permitido y límite conservan
solo `CAP_SETUID` y `CAP_SETGID` para cambiar la identidad del hijo,
`CAP_SETPCAP` para vaciar el conjunto límite del hijo en su transición y
`CAP_KILL` para señalizar los hijos propios por `pidfd`. Los conjuntos
inheritable y ambiental quedan vacíos. La administración de cgroups se
limita por permisos del kernel al subárbol delegado, sin `CAP_SYS_ADMIN`.
Se comprueban los IDs y conjuntos antes de abrir la atención del socket,
incluida la ausencia de `CAP_DAC_OVERRIDE`, `CAP_DAC_READ_SEARCH` y
`CAP_SYS_PTRACE`. Un fallo impide operar.

Cada petición se limita a la instalación del `ctl` autenticado mediante
`SO_PEERCRED` en el socket Unix local. El registro fija los UID/GID, rutas
absolutas de PHP y entrypoints, directorio de trabajo y argumentos admitidos.
El protocolo solo permite iniciar y detener operaciones registradas y adquirir
o liberar la exclusión de escritores. No acepta shell, rutas de custodia,
PID ni cgroups aportados por el cliente. Deploy, backup y restore se ejecutan
como `ctl`. Las capacidades de cambio de identidad y señalización siguen
siendo amplias en el espacio de usuarios del host. Un compromiso del
supervisor podría suplantar a `ctl` o señalizar otros procesos, incluso de otra
instalación. La reducción protege frente a accesos directos por el UID del
servicio y limita las operaciones del protocolo. El supervisor sigue siendo
un componente de confianza con impacto sobre ambas custodias.

En el hijo, antes de `execve`, el lanzador nativo activa `no_new_privs`, limpia
capacidades ambientales y vacía el conjunto límite mientras conserva los
permisos de transición. Ejecuta `setgroups(0)`,
`setresgid` y `setresuid` para `rt`, y deja vacíos los conjuntos efectivo,
permitido e inheritable. Comprueba el éxito de cada llamada, `getgroups` vacío,
los tres UID y GID (real, efectivo y guardado) iguales a los IDs autorizados,
`no_new_privs=1` y los cinco conjuntos de capacidades vacíos. Un fallo impide
`execve`.

### Contención y parada de escritores (Linux)

Cada instalación tiene un subárbol cgroup v2 delegado al supervisor y un
cgroup de dominio por operación con acceso escritor como `rt`, incluidos HTTP,
worker y consolas. El hijo nace dentro del cgroup con
`clone3(CLONE_INTO_CGROUP | CLONE_PIDFD)` antes de ejecutar código de la
operación. El UID `rt` se reserva a estos lanzamientos: el aprovisionamiento
impide login, tareas externas y delegación de cgroups a `ctl` o `rt`. Los
descendientes heredan el cgroup incluso si se desvinculan del padre. Las
operaciones escritoras de `ctl` se serializan con la misma exclusión por
instalación. No se admite otro escritor fuera de esas reglas.

En parada, cancelación, pérdida del canal de control o fallo parcial, el
supervisor cierra primero la admisión de escritores de la instalación.
Solicita `SIGTERM` por los `pidfd` propios y recoge los estados de salida.
Tras un plazo acotado, si aún quedan procesos, escribe `1` en `cgroup.kill`
de cada operación activa. Solo certifica la parada cuando ha recogido sus
hijos directos y `cgroup.events` informa `populated 0` para el subárbol de
escritores completo. Conserva cerrada la admisión bajo la misma exclusión
durante backup, restore o adopción. Si no puede acreditar el vacío o pierde
la autoridad del supervisor, se bloquea la operación. Al reiniciar se
reconcilian los cgroups registrados y la operación offline pendiente antes de
admitir otro lanzamiento. Un PID recogido o un listener cerrado son señales
de progreso, no certificados de parada.

[cgroup v2](https://docs.kernel.org/admin-guide/cgroup-v2.html) ·
[clone3 y CLONE_INTO_CGROUP](https://man7.org/linux/man-pages/man2/clone3.2.html)

### Entorno y descriptores

Se construye un entorno nuevo por rol y comando a partir de una lista cerrada.
`PATH` se genera con directorios absolutos de la toolchain verificada y del
sistema, protegidos frente a `rt`, sin segmentos vacíos, relativos o derivados
del host. Se invocan los binarios por ruta absoluta, con configuración PHP
de confianza. En Linux, `LC_ALL` se fija a `C`. En Windows se incluyen solo
las variables de sistema necesarias (`SystemRoot` y `WINDIR` validados), con
la misma regla de rutas confiables. `TEMP`, `TMP` y `TMPDIR` apuntan los tres
al temporal privado del rol y de la instalación, creado antes de arrancar.

`APOLLO_RUNTIME_CONTEXT` se construye con un esquema versionado cerrado.
Incluye exactamente `schema_version`, `operator_id`, `installation_id`,
`environment`, `runtime_root`, `database_name`, `trusted_origin` y
`cookie_name`. Los consumidores PHP validan esa proyección y rechazan campos
extra. Revisiones de release y core, referencia de clave, principales, rutas
y credenciales de custodia pertenecen al control. Las demás variables de
aplicación admitidas se limitan a las siguientes y se derivan de la
proyección o de constantes del perfil.

- Aplicación y vínculo incluyen `APP_NAME`, `APP_ENV`, `APP_DEBUG`,
  `APP_URL`, `APOLLO_OPERATOR_ID`, `APOLLO_FRONTEND_ORIGIN`,
  `APOLLO_IDENTITY_BOOTSTRAP`, `DB_CONNECTION` y `DB_DATABASE`.
- Para sesión se admiten `SESSION_COOKIE`, `SESSION_DOMAIN`,
  `SESSION_SECURE_COOKIE`, `SESSION_HTTP_ONLY`, `SESSION_SAME_SITE` y
  `SESSION_DRIVER`.
- Los proveedores y rutas se fijan con `CACHE_STORE`, `QUEUE_CONNECTION`,
  `MAIL_MAILER`, `LOG_CHANNEL`, `LOG_STDERR_FORMATTER`, `LARAVEL_STORAGE_PATH`,
  `APP_CONFIG_CACHE`, `APP_PACKAGES_CACHE`, `APP_SERVICES_CACHE`,
  `APP_ROUTES_CACHE` y `APP_EVENTS_CACHE`.
- HTTP recibe además `APOLLO_HTTP_INSTANCE`, generado para el listener.

Las credenciales de aplicación llegan por el archivo `.env.apollo` protegido.
La migración recibe un contexto de control propio, limitado al vínculo de
operador/instalación/base y a la ruta del entorno validado. Los subprocesos SQL
de respaldo y restauración reciben los parámetros PG construidos por el
control para esa conexión y su entorno base confiable. Los overrides de PHP,
cargador dinámico y Node del invocador quedan excluidos.

Antes de ejecutar PHP, el lanzador sustituye los descriptores 0, 1 y 2 por
los canales fijados para el comando (`/dev/null` y pipes de salida cuando
corresponda) y cierra todos los demás mediante `close_range(3, UINT_MAX, 0)`.
El canal del supervisor queda fuera del hijo. En Windows se restringe la
herencia a la lista explícita de handles de E/S mediante
`PROC_THREAD_ATTRIBUTE_HANDLE_LIST`.

### Recorrido, restauración y publicación

El respaldo y la restauración corren como `ctl`, propietario de
`runtime_root`. Se confirma la parada de HTTP, worker y demás escritores y
se bloquean nuevos arranques del candidato durante la operación. Se mantiene
el rol SQL runtime sin LOGIN y sin sesiones. La clave de respaldo la entrega
`ctl` desde custodia.

En Linux un adaptador nativo sin privilegios abre las raíces verificadas una
vez y conserva sus descriptores. Enumera desde directorios abiertos y vuelve a
resolver cada ruta relativa completa desde la raíz de origen con `openat2`,
`RESOLVE_BENEATH | RESOLVE_NO_SYMLINKS | RESOLVE_NO_XDEV` y `O_CLOEXEC`.
Contrasta identidad de los directorios observados, comprueba con `fstat`
tipo, propietario, grupo y modo y exige un solo enlace en cada archivo
regular. Los bytes llegan desde el objeto abierto, nunca por reapertura por
nombre en Node o PHP. Una sustitución, tipo especial, enlace, escape o
cambio detectado aborta la operación. Se usa apertura no bloqueante antes de
validar el tipo en el origen.

La extracción empieza en un candidato `0700` con un padre `ctl:ctl` `0700`
en el mismo sistema de archivos que el destino. Usa `mkdirat` respecto a
padres abiertos y `openat2` con las mismas restricciones y
`O_CREAT | O_EXCL` para archivos. Solo el restaurador escribe en ese árbol.
Aplica `fchown` y después `fchmod` a los objetos abiertos, verifica con
`fstat` y sincroniza archivos y directorios. Los datos compartidos se
preparan como `ctl:rt` con directorios `2770` y archivos `0660`, todavía
inaccesibles a `rt` por el padre privado. El material de trabajo queda
`0700`/`0600` para `ctl`. Con la transacción SQL confirmada y las
verificaciones completas, publica por `renameat2(RENAME_NOREPLACE)`
relativo a los padres abiertos. Solo se admite un destino ausente o el
esqueleto vacío previsto por el formato, retirado bajo el mismo bloqueo y
mediante operaciones relativas. Nunca se reemplazan datos existentes.
Sincroniza ambos padres tras publicar. Publicar los archivos mantiene
`NOLOGIN` y el runtime detenido.

En Windows el adaptador abre cada componente con `NtCreateFile`, nombre
relativo al handle padre y `FILE_OPEN_REPARSE_POINT`. Rechaza reparse points
y enlaces múltiples en archivos, contrasta IDs de archivo y volumen y conserva
los handles sin compartir borrado durante el recorrido y la extracción.
La lista de directorios y el contenido salen de esos mismos handles. La
preparación usa DACL privada según el perfil y aplica propietario y DACL
con `SetSecurityInfo` sobre cada handle, con verificación antes de publicar.
El renombrado usa `SetFileInformationByHandle(FileRenameInfo)` sobre el
handle del candidato, relativo al handle de destino y sin reemplazo.
Tras verificar el árbol, el adaptador cierra los handles de descendientes
que impidan renombrarlo bajo la misma exclusión de escritores. Esta exige
parar los procesos del SID compartido que participen en la instalación.

La API pública de filesystem de Node y las funciones estándar de PHP carecen de
la apertura relativa requerida por este contrato. Node invoca el adaptador
nativo bajo `ctl` y por canales privados intercambia nombres relativos validados
y streams; el adaptador mantiene los handles hasta finalizar. Si las primitivas
requeridas no están disponibles se rechaza la operación. No se usa una secuencia
`realpath`/`lstat` seguida de una apertura por nombre como sustituto.

### Recuperación del commit SQL y la publicación

Se amplía el recibo de `apollo_platform.restore_activations` de la
[PR #154](https://github.com/IngBisono/apollo-erp/pull/154). Bajo exclusión de
escritores, `ctl` sincroniza el árbol extraído y su padre privado antes del
SQL, según las primitivas de cada plataforma. Registra en custodia un diario
durable, versionado y actualizado atómicamente, vinculado al descriptor de
destino. Registra `restore_id`, `snapshot_id` del respaldo autenticado, huella
del manifiesto autenticado, identidad del candidato (dispositivo e inodo en
Linux, volumen e ID de archivo en Windows), destino esperado y estado
`prepared`. El diario y los archivos necesarios para revalidar el manifiesto
se conservan hasta resolver el intento. No se almacenan claves en el diario.

La misma transacción que importa el dump y comprueba el vínculo registra en
SQL el recibo pendiente con los mismos identificadores y vínculo del candidato
y manifiesto, más la huella de clave de aplicación de la PR #154. La fila
confirma el commit y comienza con publicación pendiente y `verified_at` vacío.
La comprobación de base vacía rige para una importación nueva. El diario
avanza a `sql_committed` al comprobar el recibo y a `published` solo tras
publicar, comprobar el árbol final y sincronizar los padres en Linux. Windows
vacía los archivos y verifica el árbol publicado por handle. Como no acredita
el vaciado del directorio, vuelve a verificar el inventario íntegro antes de
activar y, antes de arrancar, comprueba por handle que el árbol publicado
existe y conserva la identidad certificada. Un resultado
incierto devuelve `backup_recovery_uncertain` y mantiene cerrados los arranques.

Para reanudar, `ctl` recupera la exclusión, verifica `NOLOGIN` y ausencia de
sesiones, y coteja el vínculo a la instalación, base, rol y huella de clave con
el recibo SQL y el diario. Reabre por handles el candidato en el padre privado
y el destino. Solo admite el candidato identificado en exactamente una
ubicación y coteja por objeto el inventario íntegro, hashes, propietarios,
permisos y tipos contra el manifiesto autenticado y el perfil. Con recibo
coincidente y candidato aún privado, reanuda solo la publicación. Si el mismo
árbol ya está en destino, completa las comprobaciones y el vaciado aplicable
sin renombrar de nuevo. Ambos caminos omiten `pg_restore` y conservan el
`restore_id`. Si hay discrepancia, falta el árbol, la base poblada carece de
recibo coincidente o no se puede decidir el estado, mantiene el intento aislado.
La reconstrucción exige un destino vacío y un espacio de archivos nuevos,
provisionados y autorizados explícitamente, y el respaldo autenticado original.
Se conserva el intento anterior para diagnóstico sin limpiar ni sobrescribir
automáticamente la base o el almacenamiento. Si se confirma rollback y el
destino sigue vacío, se puede preparar un intento nuevo con otro `restore_id`.

Tras comprobar la publicación y retirar el espacio privado de extracción,
el control marca el recibo SQL como publicado y fija `verified_at` de forma
idempotente para ese vínculo. Solo entonces devuelve `restored-offline`.
La activación offline de la PR #154 exige ese recibo y conserva su
revocación de accesos, cuarentena de cola y `activated_at` transaccionales.
El arranque sigue bloqueado con recibo pendiente, incluso si alguien concede
LOGIN antes de tiempo. El diario de custodia cubre también la etapa anterior
al recibo y una caída entre el vaciado y su certificación SQL. La activación
sigue siendo la operación separada de la PR #154.

### Checkpoints históricos

`storage/app/private/checkpoints` y todo su subárbol constituyen una ruta
reservada. Los respaldos nuevos omiten ese nombre antes de enumerar su
contenido. En cualquier restauración se rechaza el paquete completo si el
manifiesto autenticado contiene ese prefijo por componentes, incluida una
variante de mayúsculas y minúsculas. La validación de nombres excluye aliases
del filesystem y ocurre antes de extracción, importación SQL y publicación.
Los checkpoints nuevos se generan únicamente en `custody_root`.

Antes de habilitar el perfil, `ctl` comprueba que el almacenamiento de destino
carece del subárbol reservado. Para una instalación anterior, primero se
retiran del servicio los lanzadores viejos, sus credenciales de ejecución y
todos los escritores del perfil anterior, incluidos los que quedaron fuera de
los cgroups nuevos. Se bloquean nuevos arranques y LOGIN SQL. Si no se puede
demostrar la exclusión, se requiere una ventana con reinicio controlado y
arranque previo deshabilitado, o se aborta la adopción. Bajo esa exclusión se
provisiona un árbol nuevo y se incorporan solo datos validados ajenos al
subárbol reservado, o se retira ese subárbol del árbol existente antes de
habilitar el grupo compartido o conceder acceso a `rt`. El retiro por handles
queda bajo un padre privado inaccesible a `rt`, fuera de raíces activas y de
respaldo. Si se conserva para diagnóstico, sigue siendo material no confiable
y nunca se usa para rollback. La revisión por componentes y aliases es la
misma que para respaldos y se repite antes del primer arranque. Los checkpoints
se regeneran en custodia desde la release verificada, validando el entorno y
el vínculo vigentes y reconstruyendo las cachés con entradas protegidas.

### Validación de DACL (Windows)

Se conserva el patrón de fixtures de `owner-policy-windows-fixture.ps1`.
La raíz, cada directorio y archivo privado y los ancestros con capacidad de
sustitución se inspeccionan por handle, sin seguir reparse points. Se
obtiene el descriptor con `GetSecurityInfo` y se exige propietario esperado,
DACL presente y no nula. En objetos privados, el propietario es el SID de
la instalación y la DACL es protegida en las raíces o deriva exclusivamente
de la política privada validada. Solo el SID autorizado recibe derechos
privados. Se aplican las reglas de herencia, máscaras genéricas, ACE aplicables
al objeto y orden de concesiones y denegaciones. El SID autorizado debe
obtener recorrido/listado y lectura, además de creación, escritura,
borrado y renombrado donde su operación lo requiere, y lectura del descriptor
para validar. Una ACE ambigua o no soportada falla cerrado.

En la cadena de ancestros se exige propietario de confianza (SID autorizado,
SYSTEM o Administradores locales) y se rechazan derechos aplicables de
terceros que permitan alterar DACL o propietario, borrar o renombrar
(`DELETE`, `FILE_DELETE_CHILD` del padre), crear reemplazos o alterar
atributos para redirigir la resolución. El derecho de recorrido por sí solo
no acredita protección de los descendientes.

### Plan de pruebas

**Linux (CI, `ubuntu-24.04`, `tests/isolation/`)**: el job crea con `useradd`
las cuentas reales de dos instalaciones A y B. Cada control positivo debe
funcionar con sus comandos reales. Cada caso negativo falla el job si se
acepta el fixture, se observa un efecto prohibido o falta el punto de
sincronización de la prueba.

1. **Cachés ejecutables.** Ejercitar migración y rollback completos y comprobar
   el UID de ambos `apollo:about`, de `migrate.php` y de `config:cache`.
   Como `rt`, intentar modificar, borrar y reemplazar cada caché protegida y
   sus padres. Colocar en la caché de datos archivos PHP sintéticos con un
   marcador verificable de ejecución, calibrado en una prueba aislada.
   Ejercitar las consolas de control,
   incluido un arranque con caché requerida ausente. Falla si el runtime
   consigue alterarlas o si el control carga un señuelo, incluso como fallback.
2. **Credenciales y parada.** Arrancar HTTP y worker desde un supervisor con un
   grupo suplementario de la otra instalación. Inspeccionar las credenciales
   reales de ambos PHP (los tres UID/GID, grupos, `NoNewPrivs` y los cinco
   conjuntos de capacidades) y verificar que el acceso que concedía ese grupo
   falla. Forzar un error de transición y comprobar que PHP jamás arranca.
   Pedir parada normal y cancelación tras un arranque parcial. Verificar
   recolección de hijos, cierre del listener y ausencia de procesamiento del
   worker. Un tercero o un `ctl` de otra instalación no puede iniciar ni
   detener esos hijos. Un worker sintético crea un descendiente que abre un
   archivo de `storage`, se desvincula de la sesión y sigue escribiendo tras
   recoger al padre. Una barrera del fixture confirma el progreso de esas
   escrituras y `populated 1` con el padre ya recogido. En esa ventana se
   solicita respaldo por el flujo real y se exige que no alcance `pg_dump`
   ni lea `storage`. Al permitir la escalada, debe terminar el descendiente,
   quedar `populated 0` en todo el subárbol escritor y funcionar el respaldo
   como `ctl` bajo la exclusión. Se comprueba además que arranques
   concurrentes y un intento de salir del cgroup como `rt` se rechazan.
3. **Entorno y descriptores.** Lanzar HTTP y worker desde un entorno con
   valores señuelo en `PATH`, temporales, variables PHP y un campo exclusivo
   del descriptor, y con un descriptor heredable a un archivo de custodia
   sintético. Confirmar que el descriptor estaba abierto y heredable en el
   punto de lanzamiento. En los procesos PHP se exige la proyección exacta,
   temporales propios utilizables y ausencia de rutas, valores y handles
   señuelo. Falla si el hijo lee el señuelo por descriptor o ejecuta una
   herramienta desde el `PATH` inyectado.
4. **Recorrido y publicación.** Una barrera de prueba detiene cada recorrido
   después de observar un directorio intermedio y antes de abrir el hijo.
   Un actor del fixture sustituye ese directorio por un enlace hacia un
   señuelo externo en el origen del respaldo y, por separado, en el candidato
   de restore. El caso exige abortar sin archivar bytes externos ni publicar
   candidato. Comprueba que contenido, propietario, grupo y modo del señuelo
   siguen intactos. Un intento de escritura como `rt` durante la extracción
   y preparación de modos debe fallar hasta el renombrado de publicación.
5. **Checkpoints.** Colocar un checkpoint sintético en la ruta reservada y
   datos válidos vecinos. El manifiesto autenticado de un respaldo nuevo
   conserva los datos vecinos y omite el checkpoint. Un fixture histórico
   auténtico con checkpoint, incluida una variante de capitalización, se
   rechaza antes de importar o publicar y queda inaccesible a `rt`. Un fixture
   histórico equivalente sin checkpoint se restaura correctamente. Preparar
   una instalación del perfil anterior con un checkpoint señuelo, datos
   vecinos y un escritor que mantenga un archivo abierto. La adopción se
   bloquea con ese escritor activo. Tras acreditar la exclusión, probar el
   retiro en el árbol existente y el caso de árbol nuevo. Verificar desde el
   primer arranque real como `rt` que los datos vecinos son utilizables y que
   el checkpoint previo, incluido cualquier material retirado, es inaccesible.
   Un rollback del nuevo perfil usa únicamente el checkpoint regenerado a
   partir de la release verificada. Falla si aparece el marcador del señuelo.
6. **Propiedad y grupos.** HTTP y worker crean archivos y subdirectorios con
   los modos requeridos. `ctl` los respalda en PostgreSQL real y restaura
   como `ctl` en el destino offline. Un proceso real con identidad `rt`
   lee, modifica y crea archivos restaurados sin activar el candidato.
   En ambos sentidos, `rt` y `ctl` de A/B no pueden leer ni escribir
   almacenamiento, entorno, cachés privadas o custodia de la otra instalación.
   Cada `rt` lee su entorno sin poder modificarlo ni acceder al descriptor,
   credenciales, clave o checkpoints propios, y falla un intento de
   `ptrace` al control. El verificador rechaza membresías adicionales,
   modos o dueños erróneos, ACL de acceso o por defecto adicionales y
   ancestros sustituibles.
7. **Autoridad del supervisor.** Instalar el binario y registro en sus rutas
   finales e intentar modificarlos o sustituirlos, incluidas dependencias y
   ancestros, como `ctl` y `rt`. Un señuelo de carga en el entorno o checkout
   carece de efecto. Después de provisionar y antes de admitir peticiones,
   inspeccionar `/proc` para comprobar los tres UID/GID, grupos, `NoNewPrivs`
   y máscaras de capacidades exactas del padre real. Con esas credenciales y
   sin cambiarlas, una sonda del supervisor comprueba que se deniega leer
   ambas custodias y escribir fuera del subárbol cgroup delegado. Un fallo
   inducido al reducir privilegios debe impedir que atienda el socket. El
   control positivo arranca y detiene el runtime con las capacidades finales.
8. **Recuperación SQL y publicación.** Con PostgreSQL real y datos sintéticos,
   terminar al restaurador tras confirmar el commit y antes de renombrar.
   Repetir en Linux tras renombrar y antes de sincronizar ambos padres. En
   ambos casos inspeccionar el recibo pendiente, impedir la activación y
   reiniciar el restaurador. El caso positivo exige reanudar con el mismo
   `restore_id`, con una única importación SQL y el árbol exacto publicado.
   Verificar que vuelva a devolver `restored-offline` si se pierde la
   confirmación final. Probar también expediente o recibo ausente o cruzado,
   candidato sustituido o alterado, y destino ocupado. Cada caso mantiene el
   candidato offline, conserva ambos lados para diagnóstico y carece de
   efectos de activación. El caso válido pasa luego el flujo de revocación y
   cuarentena de la PR #154 y permite arrancar solo tras la activación.

**Windows (CI, `windows-2025`)**:

9. **DACL por objeto.** Un árbol completamente válido debe pasar. Con la
   misma raíz válida, se cambia por separado un descendiente para conceder
   lectura a `Everyone`, usar DACL ausente o nula, tener propietario ajeno
   o negar u omitir los derechos necesarios al SID autorizado. Se prueban
   también herencia ajena, un reparse point y un ancestro que concede
   `FILE_DELETE_CHILD` a un SID ajeno con DACL válida en el objeto privado.
   Cada fixture debe fallar en el objeto o ancestro afectado. El adaptador
   repite los intentos de sustitución en origen y destino con un reparse
   point. Se exige que el handle impida sustituir el directorio abierto y
   que un reparse point colocado antes de abrir el componente se rechace.
   En ambos casos se conservan contenido, propietario y DACL del señuelo.
   Probar además la pérdida de confirmación tras el renombrado y el rechazo
   de un árbol publicado ausente o sustituido antes de activar o arrancar.

### Límites documentados

- `root` y el administrador del host son la frontera confiable.
- En Windows, control y runtime comparten SID y el runtime tiene el acceso
  del control a custodia. La prueba acredita la estructura de permisos de
  los objetos y ancestros inspeccionados frente a cuentas no privilegiadas,
  sin acreditar acceso efectivo mediante sesiones con otras cuentas.
  Las cuentas separadas reales en Windows quedan fuera de M1.
- Fuera de este ADR: comando público de respaldo, rotación de claves y
  unidades de producción. La activación offline pertenece a la PR #154.

## Plan de implementación y coste

La opción aprobada requiere binarios nativos. Rangos de planificación en
líneas de código propias, sin fixtures, artefactos generados ni dependencias.

| Componente | Lenguaje y tamaño | Superficie de seguridad |
| --- | --- | --- |
| Lanzador Linux | C, 150–300 líneas | Transición de UID/GID, grupos, capacidades, entorno, cierre de descriptores y ejecución. Se enlaza en el supervisor. |
| Supervisor y aprovisionamiento Linux | C y script de provisionamiento, 450–850 líneas | Socket local, identidad del par, privilegios residuales, registro, exclusión, `pidfd`, cgroup v2 y recuperación tras perder el canal. |
| Adaptador Linux | C, 350–650 líneas | `openat2` por syscall, recorrido anclado, tipos y metadatos, streams, publicación sin reemplazo y sincronización. Corre como `ctl`. |
| Adaptador, DACL y lanzamiento Windows | C, 650–1 150 líneas | Handles relativos, reparse points, IDs, interpretación de ACE, permisos de sustitución, lista de handles heredados y publicación. Corre con el SID del perfil. |
| Integración de lifecycle, custodia y recibo | JavaScript y PHP/SQL, 450–850 líneas | Vínculo del descriptor, permisos, exclusión, transición histórica, recuperación de commit/publicación y activación offline. |

El total estimado para el contrato completo es **2 050–3 800 líneas** antes
de pruebas. La revisión del protocolo privilegiado, la semántica de DACL y
las pruebas de recuperación pesan más que el tamaño de los binarios.

Riesgo de los componentes nativos. El lanzador y el supervisor son C con
privilegios de transición de identidad. Un defecto de memoria o de protocolo en
ellos anula las garantías que el resto del contrato construye. Los adaptadores
corren con el UID de `ctl`, cuya custodia es el activo protegido. El equipo no
mantiene hoy código C ni toolchain nativa, de modo que la estimación incluye la
curva de aprendizaje y la revisión externa de seguridad, pero no la absorbe
del todo. Los rangos de líneas son los más fiables en Linux. El intérprete de
DACL de Windows es la estimación más incierta, porque evaluar el acceso
efectivo (herencia, denegaciones, máscaras genéricas) replica lógica del
sistema, y su cota superior puede quedarse corta. Cada PR de implementación
compila con sanitizadores (ASan y UBSan) en CI, aplica fuzzing al protocolo
del supervisor y exige revisión de seguridad independiente antes de fusionar.
El incremento 4 no es necesario para el criterio de #10, que se acredita en
Linux, y puede diferirse sin bloquearlo.

### Build, distribución y procedencia

- Compilar en `ubuntu-24.04` con GCC, headers UAPI de Linux y enlace dinámico
  con glibc. En `windows-2025`, compilar con MSVC y Windows SDK, con CRT
  dinámico. Fijar versiones, flags y ABI mínima soportada en cada PR de
  implementación. Ejecutar fixtures contra el binario compilado del mismo
  SHA, con advertencias de compilador tratadas como error. Empaquetar ELF
  Linux y EXE Windows por arquitectura soportada, con SHA-256 y versión de
  release. La primera matriz acredita x64. ARM64 exige su build y pruebas
  propios antes de distribuirse como soportado. Instalar el supervisor y su
  registro en rutas administradas según el contrato.
- El código propio se distribuye bajo [ADR-0013](0013-proprietary-commercial-licensing.md).
  Conforme a [ADR-0004](0004-licensing-and-provenance.md), registrar por
  artefacto toolchain, SDK, fuentes o fragmentos reutilizados, flags y enlace
  efectivo. Incluir en el SBOM binarios, dependencias por plataforma,
  versiones/ABI y relación de enlace; distinguir librerías del host y las
  redistribuidas. Registrar procedencia y avisos aplicables en
  `THIRD_PARTY_NOTICES`, incluso si las dependencias llegan fuera de npm o
  Composer. Verificar la licencia LGPL por biblioteca/archivo de glibc y la
  posibilidad de reemplazo por enlace dinámico. Si se redistribuye glibc, se
  aplican las obligaciones de avisos, licencia y fuente correspondiente. Si
  se distribuye el CRT de Microsoft, usar solo el redistribuible autorizado
  para la versión y arquitectura, inventariar los archivos y revisar sus
  términos antes de publicar. El plan parte de runtimes instalados por el
  sistema o el administrador.

[openat2](https://man7.org/linux/man-pages/man2/openat2.2.html) ·
[Capacidades Linux](https://man7.org/linux/man-pages/man7/capabilities.7.html) ·
[NtCreateFile](https://learn.microsoft.com/en-us/windows/win32/devnotes/ntcreatefile) ·
[FILE_RENAME_INFO](https://learn.microsoft.com/en-us/windows/win32/api/winbase/ns-winbase-file_rename_info) ·
[GetSecurityInfo](https://learn.microsoft.com/en-us/windows/win32/api/aclapi/nf-aclapi-getsecurityinfo) ·
[Licencia de glibc](https://github.com/bminor/glibc/blob/master/COPYING.LIB) ·
[Redistribución de Visual Studio](https://learn.microsoft.com/en-us/visualstudio/releases/2022/redistribution)

### CI y despliegue local

- En `core`, reservar **4–8 minutos adicionales** por ejecución aplicable:
  1–2 para compilación y aprovisionamiento, 2–4 para cuentas y lifecycle,
  1–2 para fallos de publicación reutilizando PostgreSQL y sus fixtures.
  Medir las primeras ejecuciones de Actions frente al límite actual de 40
  minutos. En el job Windows, estimar **2–4 minutos adicionales** para build
  y fixtures de handles/DACL. Son estimaciones, sujetas al coste real de CI
  y a su criterio de selección por cambios (ADR-0025).
- Linux local requiere `root` o `sudo` para aprovisionar cuentas/grupos,
  registrar binarios y delegar cgroup v2. `ctl` ejecuta respaldo y restore
  con sus permisos ordinarios. Tomar Linux 5.14 como mínimo para las
  primitivas listadas, incluido `cgroup.kill`, y probar su disponibilidad
  efectiva junto a `clone3`, `pidfd`, `openat2`, `close_range`, renombrado sin
  reemplazo y sincronización de directorios. Un kernel más nuevo puede tener
  syscalls bloqueadas o un cgroup sin delegación. Exigir el preflight también
  en CI y fallar si el kernel o el filesystem incumplen. Windows local
  necesita el NTFS y runtime compatibles, con el límite de SID compartido.

[Imagen Ubuntu 24.04 de Actions](https://github.com/actions/runner-images/blob/main/images/ubuntu/Ubuntu2404-Readme.md)

### Incrementos de PR

| Orden | Entrega y dependencia | Esfuerzo relativo |
| --- | --- | --- |
| 1 | Tras integrar las PR vigentes de #10, en particular #154 para los recibos, añadir principales, modos, bootstrap protegido y adopción de checkpoints. Probar la transición con el fixture del perfil anterior. | Medio, 2–4 días de ingeniería. |
| 2 | Sobre 1, incorporar el lanzador, supervisor y exclusión Linux. Acreditar identidades reales, privilegios del padre y parada del descendiente antes de backup. | Alto, 4–7 días. |
| 3 | Sobre 2 y #154, incorporar el adaptador Linux y el vínculo SQL/publicación. Probar recorrido, restauración y reanudación con las inyecciones de fallo. | Alto, 4–7 días. |
| 4 | Sobre el contrato y pruebas de 3, incorporar adaptador y DACL Windows, empaquetado final, procedencia, SBOM y avisos por plataforma. | Alto, 4–8 días. |

Total orientativo: **14–26 días de ingeniería** para un perfil completo,
incluidas las pruebas y revisión técnica dentro de cada incremento. La
integración final de #10 exige evidencia cruzada en CI del mismo SHA.

### Alternativas de alcance reducido

El criterio #10 se acredita en Linux con dos instalaciones y cuentas reales
`ctl` y `rt` por instalación. En las dos variantes deben pasar la denegación
cruzada de lectura/escritura, la denegación de custodia a `rt` y el respaldo y
restore ejecutados por `ctl`. Windows conserva el alcance de desarrollo de
SID compartido.

| Variante | Cómo cumple el criterio | Garantía que se cede |
| --- | --- | --- |
| Dos cuentas y gestor de servicios Linux | El administrador instala unidades fijas protegidas con `User=`/`Group=`, `KillMode=control-group` y los controles efectivos de credenciales, capacidades, entorno y descriptores. Solo se permiten acciones sobre unidades registradas para esa instalación. CI provisiona y opera esas mismas unidades con `sudo` bajo el fixture, comprueba `populated 0` antes de backup y ejecuta las operaciones de datos como `ctl`. | Se cede la portabilidad a hosts sin ese gestor. La contención y los privilegios dependen de la configuración del host y su autorización de operaciones. Se elimina el supervisor privilegiado propio y su protocolo. |
| Extracción simplificada, con candidato privado | Mantener aperturas ancladas para la captura. Extraer con Node a un árbol privado nuevo, con ancestros protegidos y sin otro escritor. Validar manifiesto, componentes, aliases, tipos y creación exclusiva. Mantener la publicación sin reemplazo, la exclusión y el vínculo SQL/archivos. | La extracción pierde defensa frente a carreras provocadas por un actor que ya pueda modificar el candidato o sus ancestros, incluidos procesos con el mismo UID de control si el host los admite fuera de la disciplina de exclusión. El beneficio depende de sostener el árbol privado de extremo a extremo. |

Se recomienda la primera variante si el mantenedor acepta exigir `systemd`
para el perfil Linux de M1. Mantiene la contención del árbol y las pruebas
de #10, y evita mantener un servidor propio con capacidad de cambiar UID y
señalizar en el host. `sudo` en CI provisionaría y operaría unidades fijas,
con el mismo mecanismo de parada que en el host. Se recomienda conservar
el recorrido anclado y la recuperación SQL/publicación del contrato. Adoptar
esta variante requiere actualizar la decisión antes de implementar. El
gestor exigido para el perfil local no selecciona el hosting de ADR-0015.

[systemd y parada de procesos](https://www.freedesktop.org/software/systemd/man/latest/systemd.kill.html)

## Consecuencias

- Se provisionan dos cuentas y un árbol de permisos por instalación en Linux, y
  el deploy deja de ser un solo proceso con una identidad.
- La implementación afecta los launchers y consumidores PHP, la preparación de
  release y caché, el descriptor, respaldo y restauración, los verificadores y
  `tests/isolation/` con sus jobs de CI.
- En Linux, un runtime comprometido queda sin acceso a los secretos de control
  y sin permiso para modificar su configuración o los ejecutables del control.
- La implementación va en los incrementos anteriores, después de las PR
  vigentes de #10 que tocan `tests/isolation/` y `scripts/platform/backup/`.
  Hasta entonces el perfil
  actual de cuenta única, descrito en `operator-backup-restore.md`, sigue vigente.
