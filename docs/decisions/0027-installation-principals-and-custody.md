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

El runner de CI inicia un supervisor nativo efímero como `root`, con entorno
limpio desde el primer arranque del binario. Su única
función privilegiada es iniciar y detener los hijos autorizados según un
registro de arranque protegido y provisionado por el runner. Cada petición se
limita a la instalación del `ctl` autenticado por credenciales del par
(`SO_PEERCRED` en un socket Unix local) y a la operación, entrypoint y argumentos
validados del perfil. El registro fija los UID/GID, rutas absolutas de PHP y
entrypoints, directorio de trabajo y parámetros admitidos. El supervisor carece de
shell, ejecución arbitraria, aceptación de PID externo y acceso a secretos
de custodia en su protocolo. Deploy, backup y restore se ejecutan como `ctl`.

En el hijo, antes de `execve`, el lanzador nativo activa `no_new_privs`, limpia
capacidades ambientales y vacía el conjunto límite mientras conserva los
permisos de transición. Ejecuta `setgroups(0)`,
`setresgid` y `setresuid` para `rt`, y deja vacíos los conjuntos efectivo,
permitido e inheritable. Comprueba el éxito de cada llamada, `getgroups` vacío,
los tres UID y GID (real, efectivo y guardado) iguales a los IDs autorizados,
`no_new_privs=1` y los cinco conjuntos de capacidades vacíos. Un fallo impide
`execve`. El supervisor conserva el `pidfd` de cada hijo propio y solicita
`SIGTERM` por ese descriptor en parada, cancelación, pérdida del canal de
control o fallo parcial. Tras un plazo acotado aplica `SIGKILL` si hace falta
y recoge el estado de salida. La parada se confirma tras recoger al hijo.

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
Sincroniza los padres tras publicar y conserva el candidato fuera de
servicio en caso de resultado incierto. Publicar los archivos no habilita
LOGIN ni inicia runtime.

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

### Checkpoints históricos

`storage/app/private/checkpoints` y todo su subárbol constituyen una ruta
reservada. Los respaldos nuevos omiten ese nombre antes de enumerar su
contenido. En cualquier restauración se rechaza el paquete completo si el
manifiesto autenticado contiene ese prefijo por componentes, incluida una
variante de mayúsculas y minúsculas. La validación de nombres excluye aliases
del filesystem y ocurre antes de extracción, importación SQL y publicación.
Los checkpoints nuevos se generan únicamente en `custody_root`.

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

### Procedencia de las herramientas

Se eligen componentes nativos pequeños de Apollo en C, con licencia
propietaria de [ADR-0013](0013-proprietary-commercial-licensing.md). El
supervisor Linux es separado del adaptador de archivos sin privilegios.
Se compilan con las toolchains de sistema del runner (GCC/glibc en Linux,
MSVC/Windows SDK en Windows) contra las API del sistema. La elección no
incorpora código de terceros ni añade paquetes de aplicación. La PR de
implementación registrará versión y procedencia de la toolchain y cualquier
biblioteca redistribuida según ADR-0004. Referencias de API.

[openat2](https://man7.org/linux/man-pages/man2/openat2.2.html),
[filesystem de Node 22](https://nodejs.org/docs/latest-v22.x/api/fs.html),
[filesystem de PHP](https://www.php.net/manual/en/ref.filesystem.php),
[capacidades de Linux](https://man7.org/linux/man-pages/man7/capabilities.7.html),
[NtCreateFile](https://learn.microsoft.com/en-us/windows/win32/devnotes/ntcreatefile),
[FILE_RENAME_INFO](https://learn.microsoft.com/en-us/windows/win32/api/winbase/ns-winbase-file_rename_info),
[GetSecurityInfo](https://learn.microsoft.com/en-us/windows/win32/api/aclapi/nf-aclapi-getsecurityinfo)
y [derechos de archivo](https://learn.microsoft.com/en-us/windows/win32/fileio/file-access-rights-constants).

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
   detener esos hijos.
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
   histórico equivalente sin checkpoint se restaura correctamente.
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

**Windows (CI, `windows-2025`)**:

7. **DACL por objeto.** Un árbol completamente válido debe pasar. Con la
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

### Límites documentados

- `root` y el administrador del host son la frontera confiable.
- En Windows, control y runtime comparten SID y el runtime tiene el acceso
  del control a custodia. La prueba acredita la estructura de permisos de
  los objetos y ancestros inspeccionados frente a cuentas no privilegiadas,
  sin acreditar acceso efectivo mediante sesiones con otras cuentas.
  Las cuentas separadas reales en Windows quedan fuera de M1.
- Fuera de M1: comando público de respaldo, rotación de claves, unidades de
  servicio de producción y activación tras restaurar.

## Consecuencias

- Se provisionan dos cuentas y un árbol de permisos por instalación en Linux, y
  el deploy deja de ser un solo proceso con una identidad.
- La implementación afecta los launchers y consumidores PHP, la preparación de
  release y caché, el descriptor, respaldo y restauración, los verificadores y
  `tests/isolation/` con sus jobs de CI.
- En Linux, un runtime comprometido queda sin acceso a los secretos de control
  y sin permiso para modificar su configuración o los ejecutables del control.
- La implementación va en una PR posterior a las PR vigentes de #10 que tocan
  `tests/isolation/` y `scripts/platform/backup/`. Hasta entonces el perfil
  actual de cuenta única, descrito en `operator-backup-restore.md`, sigue vigente.
