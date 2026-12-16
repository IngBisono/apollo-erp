# ADR-0027: Principales por instalación y custodia del respaldo

- Estado: decisión aprobada por el mantenedor el 2026-12-02; perfil Linux de dos cuentas habilitado (`twoAccountProfileEnabled() === true`)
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

En **Linux** son dos cuentas de sistema reales por instalación, lanzadas por
**unidades systemd fijas** y probadas en CI con `sudo` en el runner Ubuntu. El
perfil Linux de M1 exige systemd; no existe supervisor privilegiado propio
(véase Alternativas consideradas). En **Windows** el perfil de desarrollo sigue
con una sola cuenta, porque Node no permite cambiar de UID en `spawn` en
Windows. El adaptador nativo y la verificación de DACL por handle son un
**incremento diferido**, fuera del criterio de cierre de #10, con el límite
documentado. El hosting y la orquestación de producción quedan fuera de M1
(ADR-0015); las unidades fijas son el mecanismo del perfil local Linux, no un
destino de despliegue.

## Alternativas consideradas

| Alternativa | Por qué se descarta o difiere |
| --- | --- |
| Una cuenta por instalación, con secretos efímeros fuera del disco | Un runtime comprometido, con el mismo UID, lee `/proc/<pid>/environ` y `mem` del control y captura la clave durante el respaldo, y puede reescribir `.env.apollo`. Solo protegería el secreto en reposo y no cumple la denegación al runtime. |
| Contenedor o montaje por instalación | Introduce Docker o Podman, imagen, SBOM y supervisión como dependencia de M1, no cubre Windows y exige elegir el destino de producción, lo que reabriría ADR-0015. Los volúmenes seguirían necesitando UID por instalación. |
| Cuentas separadas reales también en Windows | Requiere credenciales o un servicio para lanzar otra cuenta y pruebas de acceso efectivo con usuarios locales. Amplía M1; queda como evolución futura. |
| Autorización por polkit en lugar de `sudo` | Aunque expresa reglas por unidad, el runner de CI no garantiza `polkitd` y mantener dos mecanismos duplicaría las pruebas. Un único `sudo` con comandos exactos se prueba de punta a punta en CI y en el host. No se adopta. |
| Supervisor privilegiado propio (socket local con `SO_PEERCRED`, `clone3` con `CLONE_INTO_CGROUP`, `pidfd`, cgroup v2 delegado, lanzador nativo) | Cubría la misma frontera, pero obliga a mantener C con capacidades de cambio de identidad y señalización sobre el host. Un fallo del protocolo comprometía ambas custodias. Coste estimado: 14–26 días y 2 050–3 800 líneas de C (incluido el adaptador Windows), con sanitizadores, fuzzing y revisión externa. systemd ya entrega por unidad identidad, capacidades, entorno, descriptores y cgroup con un componente que el host incluye y que la comunidad audita. Se rechaza por coste y por superficie propia privilegiada. Lo que se cede es la portabilidad a hosts sin systemd. |
| Extracción simplificada a un árbol privado, con Node y sin `openat2` | Pierde defensa frente a carreras de un actor que ya pueda modificar el candidato o sus ancestros, incluidos procesos con el UID de control. Ahorra 350–650 líneas de C pero no el riesgo que el contrato cubre. No se adopta: se conserva el recorrido anclado. |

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
- Windows (perfil de desarrollo; el adaptador es un incremento diferido):
  `control: {sid}` y `runtime: {sid}`, que pueden coincidir en el perfil de
  cuenta única y se declaran explícitamente.
- Linux declara además los nombres de las unidades fijas de la instalación.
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
| `/var/lib/apollo` (padre) | `root:root` | `0755` | recorrer |
| `/var/lib/apollo/<u>` y su marcador `admission-closed` | `ctl:ctl` | directorio `0750`, archivo regular `0600` | ninguno |
| `/var/lib/apollo-results/<u>` y sus archivos de resultado | `root:ctl` | directorio `0750`, archivos `0640` | ninguno (escribe por el descriptor abierto) |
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
Deploy, migración, backup y restore usan `umask 0077`. Las fases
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

Detalles del contrato en el incremento 1 y habilitación final. El lanzador
legado de cuenta única (`prepareDeployment()`) rechaza siempre con
`runtime_invalid` todo descriptor con `principals` y `custody_root`, con
independencia de `twoAccountProfileEnabled()`; los flujos de custodia
(`adopt`, `rollback`, `prepareCustodyControl` y unidades systemd) emplean su
propia ruta de preparación bajo la frontera de principales. Tras completar el
incremento 3 (ambas modalidades `--new-tree` e `--in-place`, retiro por handles,
regeneración de checkpoints en custodia, publicación de cachés protegidas,
rollback por etapa y primer arranque real con cuentas `ctl`/`rt` y PostgreSQL 16),
el perfil Linux de dos cuentas queda **habilitado**
(`twoAccountProfileEnabled() === true`). En dos
cuentas, `config:clear` lo ejecuta `ctl` sobre el destino fijo del árbol
protegido y falla cerrado ante cualquier otro tipo de archivo o enlace. El
modo protegido del bootstrap es alcanzable fijando `APOLLO_RUNTIME_CONTEXT` sin
`release_sha`, pero solo es más estricto: exige las cinco cachés protegidas y
sus rutas exactas.

Detalles del contrato en el incremento 2. La implementación en un systemd 255
real (Ubuntu 24.04) obligó a tres precisiones que este ADR no preveía. Se
registran aquí para su decisión; el código aplica la lectura más cercana al
texto.

1. `RuntimeMaxSec=150s` se emite en las consolas `oneshot`, pero systemd lo
   ignora para ese tipo (aviso en el diario). La cota efectiva es
   `TimeoutStartSec=120s`, que la prueba demuestra.
2. Tras un `SIGKILL` final, la unidad no queda `inactive` sino `failed`
   (`Result=timeout`) con el cgroup vacío, y `ctl` no puede reponerla sin una
   entrada `sudo` adicional. La certificación acepta `failed` solo con el
   cgroup del slice vacío; con el cgroup poblado se rechaza.
3. `systemctl show` no imprime `AssertPathExists` (`[unprintable]`) ni la ruta
   de `StandardOutput=truncate:`. La aserción se lee por D-Bus (`busctl`) y
   ambas directivas se acreditan además por comparación byte a byte del
   archivo de unidad, que pertenece a `root`.

Otras decisiones: `systemctl show --all` omite las listas vacías de
`ExecStartPre`, `ExecStartPost`, `ExecStop`, `ExecStopPost`, `ExecReload` y
`EnvironmentFiles`, que se tratan como vacías; `SystemCallFilter` se compara
con la expansión de `systemd-analyze syscall-filter` (el valor mostrado debe estar
dentro y puede omitir como máximo cuatro nombres que libseccomp no resuelve); se
añaden `NeedDaemonReload=no` y `ExecStartEx` (prefijos `+`, `!`) a la lista
cerrada; `<unidad>.json` del canal es el nombre de la unidad sin `.service`;
el `ExecStart` de cada unidad y las raíces de otras instalaciones llegan por un
perfil de host de `root`; y el entorno de generación de cachés
(`roleEnvironment('cache-build', ...)`) usa almacenamiento de trabajo y salida
privados bajo `custody_root`. El enunciado de que el resultado «contiene las
rutas finales» exige decidir en el incremento 3 cómo se reescriben, porque
`LARAVEL_STORAGE_PATH` determina esas rutas.

Bloqueo de custodia. El bloqueo de custodia por instalación es un `flock`
exclusivo sobre el directorio `custody_root`, adquirido siempre por la misma
función (`acquireCustodyLock`); un fallo del proceso lo libera. Cerrar y reabrir
el marcador exigen su asa. La exclusión de escritores lo mantiene desde antes de
cerrar la admisión hasta después de reabrirla y falla cerrada (`custody_locked`)
si otro lo tiene. `custody_locked` es solo el conflicto que informa `flock`
(estado 100 con `-E`); cualquier otro fallo de adquisición (directorio ausente,
propietario ajeno, falta de `flock`, plazo del auxiliar) es `custody_unavailable` y
nunca se interpreta como «otro lo tiene». El bloqueo queda atado a la identidad
(`dev`/`ino`) del directorio sobre el que se tomó: `assertCustodyLock`, que
precede a cerrar y reabrir el marcador, compara el descriptor con `lstat(custody_root)`
y un directorio sustituido bajo la misma ruta falla con `custody_unavailable`.
La reconciliación lo toma sin bloquear, relee marcador y diario
bajo el bloqueo y no retira nada si está tomado. Con el bloqueo en manos de otro,
un diario ya pendiente o un marcador ausente fallan cerrados (`admission_closed`) y
nunca devuelven `open`; con el marcador presente informa `closed`.
El incremento 3c conserva `custody_root` como autoridad del bloqueo. Cambiar
ahora a `/var/lib/apollo/<token>` permitiría que ejecutables de ambas
revisiones tomaran exclusiones diferentes sobre la misma instalación. La
adopción debe retirar las autoridades anteriores antes de cambiar el anclaje.
El padre de admisión pertenece a root y `rt` carece de acceso a su contenido.
La ventana residual de resolución del marcador por nombre queda acotada al
plano de control. El adaptador del diario solo opera sobre custodia y destino.
`runUnderExclusion` acepta `journalPending` (booleano o función leída bajo el
bloqueo): con diario pendiente rechaza con `admission_closed` antes de ejecutar y
conserva o restablece el marcador. Al terminar retira solo un marcador que cerró
esa llamada o que la reconciliación declaró residual (`journalPending` indicado
y falso); sin `journalPending` un marcador previo se deja intacto, y con
`keepClosed` la admisión permanece cerrada (restore offline, hasta la activación
de #154). El backup consulta el recibo de activación pendiente bajo el
bloqueo y después de certificar la parada (`verdictAfterStop`): la sonda SQL
exige que no existan sesiones y PostgreSQL conserva las de un rol que pasa a
NOLOGIN, de modo que solo la parada las libera. Un recibo pendiente conserva el
marcador con su motivo y rechaza con `admission_closed`. Restore y activación
reconcilian su propio recibo tras certificar la parada. Restore valida sus
entradas deterministas (directorio de trabajo, respaldo) antes de parar
unidades y reserva el motivo persistente (`retain`) para el momento en que el
intento escribe en custodia. El adaptador hereda el descriptor del mismo bloqueo para
terminar una operación relativa en curso si muere el controlador. El
aprovisionador añade `rt` a `cron.deny` y `at.deny` con una
función común que restablece el salto de línea final y reverifica con
`grep -qxF`, sin alterar a los usuarios ya listados. Un `runtime_root` bajo `/home`,
`/root` o `/run/user` se rechaza (`runtime_root_hidden`) porque `ProtectHome=yes`
no puede reexponer una ruta anidada.

### Unidades systemd y verificación de identidad (Linux)

Un aprovisionador de confianza, ejecutado como `root` o mediante `sudo`
(script de shell revisado, sin servicio residente), prepara por instalación las
cuentas y grupos, el slice, las unidades fijas, el archivo `sudoers`, el
directorio de admisión y el canal de resultados, y termina. No queda ningún
componente propio con privilegios atendiendo peticiones.
Los archivos que genera antes de instalar se preparan en un directorio
temporal privado bajo `/var/lib`, con el padre y sus ancestros verificados
como propiedad de `root` y sin escritura de grupo ni de terceros. El
aprovisionador elige esa ubicación independientemente de `TMPDIR`.
El identificador de
instalación que forma los nombres de unidad (`<u>`) se restringe a
`[a-z0-9]+`, sin guiones: systemd interpreta el guion como jerarquía de slices,
y `apollo-a-b.slice` sería hijo de `apollo-a.slice`. Cada unidad, su directorio
de drop-ins y sus ancestros pertenecen a `root` y no son escribibles por
`ctl`, `rt` ni otras cuentas. PHP, cargador y bibliotecas se resuelven por
ruta absoluta desde ubicaciones administradas por `root`. El código de release
sigue las reglas de la tabla de propiedad y modos.

Las unidades son `apollo-<u>-http.service`, `apollo-<u>-worker.service` y una
unidad `oneshot` por cada consola de runtime y variante de la lista fija
(`apollo-<u>-about-pre`, `-about-rollback` y `-observe-<variante>`). Ninguna
unidad es plantilla ni recibe argumentos del cliente. Todas pertenecen a
`Slice=apollo-<u>.slice`, también de `root`.

**Valores estáticos y dinámicos.** `ExecStart=` usa `/usr/bin/env -i` para
reconstruir el entorno efectivo, incluido cuando el gestor define
`DefaultEnvironment=`. Los argumentos contienen los valores
estáticos por instalación, generados por `root` en el aprovisionamiento desde el
descriptor y la lista cerrada de variables: `APOLLO_RUNTIME_CONTEXT` con su
esquema cerrado, las variables de aplicación y sesión admitidas, rutas de
caché, `PATH`, `LC_ALL=C` y los tres temporales. Cualquier cambio de esos
valores exige que `root` regenere las unidades y recargue systemd. `ctl`
deriva el valor esperado con la misma función y bloquea si difiere. Los
valores que cambian por release o son secretos llegan por `.env.apollo` y las
cachés protegidas, nunca por la unidad. Lo generado en cada arranque, como
`APOLLO_HTTP_INSTANCE`, lo calcula el entrypoint fijo dentro del proceso y no
figura en la unidad.

| Garantía | Directivas fijadas en la unidad |
| --- | --- |
| Identidad | `User=` (`rt`), `Group=` (`shared_group`), sin `DynamicUser=`. `SupplementaryGroups=` vacío **no** elimina los grupos de NSS: systemd llama a `initgroups()` con `User=`. La garantía real es la membresía exacta descrita abajo. |
| Privilegios | `NoNewPrivileges=yes`, `CapabilityBoundingSet=` y `AmbientCapabilities=` vacíos, `UMask=0007`, `RestrictSUIDSGID=yes`, `LockPersonality=yes` |
| Entorno | `env -i` con la lista estática. `UnsetEnvironment=` quita las variables del cargador que pueden intervenir antes de que se ejecute `env`. Sin `Environment=`, `EnvironmentFile=` ni `PassEnvironment=`. |
| Descriptores | `FileDescriptorStoreMax=0`, `NotifyAccess=none`, sin sockets ni activación. El listener HTTP lo abre el propio proceso. |
| Contención | `KillMode=control-group`, `SendSIGKILL=yes`, `TimeoutStopSec=30s`, `Delegate=no`, `Restart=no`, `StartLimitIntervalSec=0`, `Type=exec` (servicios) o `oneshot` con `TimeoutStartSec=120s` y `RuntimeMaxSec=150s` (consolas) |
| Admisión | `AssertPathExists=!/var/lib/apollo/<u>/admission-closed`, de modo que el `start` falla de forma visible |
| Ejecución | `ExecStart=` absoluto sin prefijos `+`, `!` ni `!!`. Sin `ExecStartPre=`, `ExecStartPost=`, `ExecStop=`, `ExecStopPost=` ni `ExecReload=`. |
| Defensa en profundidad | `ProtectSystem=strict`, `ProtectHome=yes`, `ReadWritePaths=` solo `storage`, caché de datos y temporal, `InaccessiblePaths=` para `custody_root`, `/var/lib/apollo` y raíces de otras instalaciones, `PrivateDevices=yes`, `ProtectProc=invisible`, `ProcSubset=pid`, `ProtectControlGroups=yes`, `SystemCallFilter=@system-service`, `RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6` (la lista vacía no restringe). No sustituyen la frontera de UID, GID y modos. |

**Membresía de grupos.** Los procesos `rt` y `ctl` se comparan con los grupos
de NSS reales. Para `rt`, `getent` y el campo `Groups:` de
`/proc/<MainPID>/status` deben ser exactamente `{gid(shared_group)}`. Para
`ctl`, los grupos de su proceso deben ser exactamente `{gid(ctl),
gid(shared_group)}`. Cualquier grupo adicional impide operar, antes de
arrancar y tras arrancar.

**Lista cerrada de propiedades.** Antes de operar y tras arrancar, `ctl` ejecuta
`systemctl show --no-pager` sobre cada unidad y el slice, y exige coincidencia
exacta con la lista fijada por el contrato. Cualquier propiedad ausente,
adicional o distinta falla cerrado:

- Fuente y dependencias: `FragmentPath` bajo `root`, `SourcePath` y
  `DropInPaths` vacíos; `Requires`, `Wants`, `Requisite`, `BindsTo`, `PartOf`,
  `Upholds`, `TriggeredBy` y `Triggers` vacíos o iguales a lo esperado; `Slice`.
- Identidad y privilegios: `User`, `Group`, `SupplementaryGroups`,
  `DynamicUser`, `NoNewPrivileges`, `CapabilityBoundingSet`,
  `AmbientCapabilities`, `UMask`, `RestrictSUIDSGID`, `LockPersonality`.
- Entorno y descriptores: `Environment`, `EnvironmentFiles` y
  `PassEnvironment` vacíos, `UnsetEnvironment` con la lista fijada,
  `FileDescriptorStoreMax=0`,
  `NotifyAccess=none`, `StandardInput`, `StandardOutput`, `StandardError`.
- Ejecución: `ExecStart` esperado, y `ExecStartPre`, `ExecStartPost`,
  `ExecStop`, `ExecStopPost` y `ExecReload` vacíos.
- Contención: `KillMode`, `SendSIGKILL`, `TimeoutStopSec`, `TimeoutStartSec`,
  `RuntimeMaxSec`, `Delegate`, `Restart`, `StartLimitIntervalSec`, `Type`.
- Admisión y sandbox: `AssertPathExists`, `ProtectSystem`, `ProtectHome`,
  `ReadWritePaths`, `InaccessiblePaths`, `PrivateDevices`, `ProtectProc`,
  `ProcSubset`, `ProtectControlGroups`, `SystemCallFilter`,
  `RestrictAddressFamilies`.

`ctl` no puede leer `/proc/<pid>/environ` ni los descriptores de `rt`. En
producción, el preflight acredita entorno y descriptores solo cotejando
propiedades, y de `/proc` solo lee los campos legibles (`status`: UID, GID,
`Groups:`, `NoNewPrivs`, capacidades). Las pruebas de CI inspeccionan
`environ` y `fd` como `root` para comprobar lo que la lista no puede probar.

**Autorización con `sudo`.** `ctl` inicia y detiene las unidades de su
instalación mediante `sudo`, con un único mecanismo, sin polkit. El
aprovisionador instala `/etc/sudoers.d/apollo-<u>` (`root:root`, `0440`,
validado con `visudo -c`) con `Defaults:<ctl> env_reset`, `use_pty` y una
lista cerrada de líneas `NOPASSWD` con ejecutables absolutos y argumentos
completos. `/usr/bin/systemctl` admite `start` para HTTP y worker y `stop`
para todas las unidades registradas. El arranque de cada consola usa
`/etc/apollo/<u>/start-console <unidad>`, instalado por `root`, con su nombre
exacto. No hay comodines, ni `status` (su pager podría dar un
shell como `root`), ni `restart`, `kill`, `edit`, `set-property` ni
`systemd-run`. Las consultas del cliente usan `systemctl show --no-pager` sin `sudo`. Los
nombres sin guiones evitan colisiones de prefijo entre instalaciones. El
arranque lo ejecuta PID 1, por lo que el entorno, los grupos suplementarios y
los descriptores del invocador no llegan a la unidad.

**Canal de resultado de las consolas.** El resultado de una consola no depende
de que `ctl` lea el diario. Cada unidad `oneshot` usa
`StandardOutput=truncate:/var/lib/apollo-results/<u>/<unidad>.json`. Systemd
abre ese archivo como `root` y sigue enlaces simbólicos, así que el
aprovisionador crea cada archivo `root:<ctl>` `0640` en un directorio
`root:<ctl>` `0750`, bajo `/var/lib/apollo-results` de `root`. `ctl` lo lee
pero no puede crear, sustituir ni enlazar entradas. `rt` escribe por el
descriptor abierto y no accede al directorio. El ejecutable autorizado para
arrancar una consola mantiene un bloqueo exclusivo del archivo al ejecutar
`start`, verificar `ActiveState=inactive`, `ExecMainStatus=0` y
`Result=success`, y devolver una copia acotada del resultado. Las
solicitudes manuales mediante `sudo` usan el mismo ejecutable y bloqueo.
La consola escribe el identificador de invocación de systemd en la primera
línea antes del JSON. El cliente exige éxito y un identificador nuevo respecto
al resultado previo, y valida el contenido contra un esquema cerrado con
límite de tamaño.

El límite de confianza es `root`, PID 1 y la entrada de `sudoers`. Un `ctl`
comprometido puede iniciar y detener solo las unidades exactas de su
instalación y alterar el código y la configuración que `rt` ejecuta, algo ya
inherente a que `ctl` sea de confianza sobre `rt`. No puede cambiar de UID ni
señalizar procesos de otra instalación. Ningún servicio residente propio
retiene `CAP_SETUID`, `CAP_SETGID` ni `CAP_KILL`.

[systemd.exec](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html) ·
[systemd.service](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html) ·
[sudoers](https://www.sudo.ws/docs/man/sudoers.man/)

### Contención y parada de escritores (Linux)

Cada unidad de runtime tiene su cgroup v2, creado y poseído por systemd,
dentro de `apollo-<u>.slice`. El cgroup contiene el proceso principal y todos
los descendientes, incluso si se desvinculan o abren otra sesión. `rt` no puede
moverse de cgroup (`Delegate=no`, `ProtectControlGroups=yes`). El UID `rt` solo
ejecuta código mediante esas unidades: el aprovisionamiento usa un shell
`nologin`, impide linger, `cron` y `at`, y `sudoers` no concede a `rt` ninguna
acción. El aprovisionador rechaza una autorización de `rt` en `at.allow`,
añade `rt` a un `at.deny` existente y conserva la política exclusiva de root
si faltan ambos archivos. Las operaciones escritoras de `ctl` (deploy, migración, backup y
restore) se serializan con el bloqueo de custodia de la instalación. No se
admite otro escritor.

**Marcador de admisión.** `/var/lib/apollo` pertenece a `root` (`0755`) y
`/var/lib/apollo/<u>` a `ctl:ctl` (`0750`), de modo que `rt` no recorre ni
escribe en él. `admission-closed` es un archivo regular `ctl:ctl` `0600`, nunca
un enlace simbólico, y el verificador lo comprueba con `lstat`. Se cierra bajo
el bloqueo de custodia antes de parar escritores para deploy, backup, restore,
adopción o rollback, y se reabre al terminar la operación con éxito. Un restore
offline lo mantiene cerrado hasta que la activación de la PR #154 confirme su
recibo. Las consolas `apollo:about` y `apollo:observe` bajo `rt` también
tienen la aserción, por lo que se ejecutan solo con el marcador abierto: el
rollback lo reabre antes de la comprobación final. Al iniciar cualquier
operación, `ctl` reconcilia: si el marcador existe sin bloqueo de custodia ni
diario pendiente, es residual y lo retira. Si hay un diario pendiente, conserva
el marcador o lo restablece bajo el bloqueo del directorio de custodia si
falta. El arranque falla con `admission_closed`, no con un error genérico
de unidad. Con el marcador cerrado, ni un arranque manual ni una política de
reinicio lanzan un escritor, porque la aserción de la unidad falla el `start`.

**Parada.** `ctl` ejecuta `sudo systemctl stop` sobre cada unidad escritora de
la instalación. Con `KillMode=control-group`, systemd envía `SIGTERM` a todo el
cgroup y, tras `TimeoutStopSec=30s`, `SIGKILL`. `ctl` espera como máximo 60
segundos por unidad y 120 segundos en total. Cuando el proceso principal
termina antes que sus descendientes, la unidad permanece en `deactivating`
hasta vaciar el cgroup. El retorno de `systemctl stop` no certifica nada. El
cgroup es la evidencia primaria: `ctl` exige que el `ControlGroup` de
`apollo-<u>.slice` no exista o informe `populated 0` en `cgroup.events`, y que
cada unidad registrada esté `inactive`. Un estado `failed` con el cgroup
poblado no certifica la parada: tiene el mismo efecto que `deactivating` y se
reintenta hasta el plazo. Como evidencia secundaria, `ctl` escanea `/proc` en
busca de procesos con UID real, efectivo, guardado o de sistema de archivos
igual al de `rt`. Antes, el preflight comprueba que `/proc` carece de `hidepid`
(`hidepid=1` o `2`) y que `ctl` ve el proceso principal de una unidad de
prueba, porque de otro modo el escaneo daría un vacío falso. Si no puede
acreditar el vacío en el plazo, la operación se bloquea con
`backup_stop_uncertain` y requiere intervención de `root`, pues `ctl` carece
de permiso para señalizar. Se conserva el marcador y el bloqueo durante backup,
restore o adopción. Al reiniciar el control, reconcilia marcador, unidades y
operación offline pendiente antes de admitir otro arranque. Un PID recogido,
un listener cerrado o el retorno de `systemctl stop` son señales de progreso,
no certificados de parada.

[cgroup v2](https://docs.kernel.org/admin-guide/cgroup-v2.html) ·
[systemd.kill](https://www.freedesktop.org/software/systemd/man/latest/systemd.kill.html)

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

Systemd establece los descriptores 0, 1 y 2 de cada unidad (`/dev/null` para
entrada y diario para salida) y no hereda ningún otro, porque el arranque lo
ejecuta PID 1 y no el proceso que invoca `systemctl`. Las unidades no usan
almacén de descriptores ni activación por socket. En Windows, cuando se
retome el incremento diferido, la herencia se restringirá a la lista explícita
de handles de E/S mediante `PROC_THREAD_ATTRIBUTE_HANDLE_LIST`.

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
validar el tipo en el origen. Un listado solo se confirma si, tras enumerar,
el descriptor anclado y la ruta resuelta de nuevo desde su raíz conservan
dev/ino, propietario, modo, tamaño, `mtime` y `ctime`; un directorio vacío
sustituido o con entradas añadidas o retiradas durante el listado es un error,
no una lista vacía o parcial. La comparación de `mtime` y `ctime` tiene la
granularidad del reloj del kernel: un cambio dentro del mismo tick puede
no alterarlos. Ese hueco lo cubren la revalidación de identidad de cada hijo
al abrirlo y la exclusión de escritores sobre el árbol, que el listado no
sustituye. Una lectura vacía todos sus bytes hacia el
canal antes de certificar la estabilidad del archivo. Los límites de ruta del
adaptador cubren el formato de respaldo: `backupRelativePath()` admite 1024
unidades UTF-16 (3 bytes UTF-8 cada una como máximo, 3072 bytes) y hasta 512
componentes, por lo que el adaptador admite 3072 bytes y 512 niveles. Cada
componente queda limitado por el `NAME_MAX` de 255 bytes del sistema de
archivos, una restricción de Linux que el formato no expresa.

La extracción empieza en un candidato `0700` con un padre `ctl:ctl` `0700`
en el mismo sistema de archivos que el destino. Usa `mkdirat` respecto a
padres abiertos solo para directorios, porque `mkdirat` no admite flags de
resolución, y confirma que el directorio creado es el que resuelve la ruta
relativa completa desde la raíz anclada (lo retira si el padre se movió). Los
archivos se crean con `openat2` desde la raíz anclada y la ruta relativa
completa, con `RESOLVE_BENEATH | RESOLVE_NO_SYMLINKS | RESOLVE_NO_XDEV` y
`O_CREAT | O_EXCL`. Solo el restaurador escribe en ese árbol. La exclusión de
escritores debe impedir que se mueva el padre durante `mkdirat()`, además de
durante la publicación; el retiro tras la comprobación es una defensa y no
sustituye esa exclusión.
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

**Incremento diferido (fuera del criterio de cierre de #10).** En M1 Windows
conserva el comportamiento actual de cuenta única, sin este adaptador. Los
requisitos siguientes fijan lo que se exigirá al retomarlo; no se implementan en M1.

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
carece del subárbol reservado. La adopción se hace en una ventana administrada.
El administrador del host retira los lanzadores y credenciales legados,
deshabilita el arranque previo y reinicia el host. El administrador de
PostgreSQL mantiene el rol de la aplicación en `NOLOGIN` y sin sesiones.
Al iniciar, al reanudar y antes de las etapas irreversibles, `ctl` comprueba
bajo el bloqueo de custodia la constancia root vinculada al arranque vigente,
el estado de las unidades, la ausencia de las rutas inventariadas, los UID en
`/proc` incluidos los procesos fuera de cgroups, y el cerco SQL de la instalación.
El comando conserva su marcador de admisión hasta certificar la adopción o
completar el rollback. Cada administrador levanta su propio cerco al recibir
el paso auditado de continuación.

#### Ventana administrada y recibo de adopción

Antes de la primera etapa, un marcador vacío puede continuar bajo el bloqueo
después de repetir el preflight. Para publicar el contexto o el resultado
terminal, el controlador sincroniza un temporal privado vinculado al inodo
del marcador, lo sustituye con rename y sincroniza el directorio. Tras un
corte previo al rename, el reintento descarta ese temporal bajo el mismo
bloqueo y vuelve a comprobar el estado durable. Un marcador canónico
incompleto de origen incierto conserva la admisión cerrada.

El resultado terminal de la ventana administrada se registra en `custody_root`
como `adoption-outcome-<operation_id>.json` (`ctl:ctl`, modo `0600`), preparado
por archivo temporal `.staged` con `flush`, `renameat2(RENAME_NOREPLACE)` y
sincronización del directorio. El formato vigente (`schema_version: 2`) incluye
`schema_version`, `installation_id`, `operation_id`, `status` (`adopted-offline`
o `rolled-back-offline`), `release_sha`, `environment_fingerprint`,
`context_digest` (SHA-256 hexadecimal de 64 caracteres que vincula el descriptor,
el inventario de la ventana administrada, el vínculo SQL y la huella del
entorno) y `next_steps`.

Los recibos del formato base (`schema_version: 1`, sin `context_digest`) no
permiten verificar el contexto por sí mismos. Ante un recibo `schema_version: 1`
(o un archivo `.staged` sin marcador), el controlador nunca crea un marcador de
admisión nuevo ni altera el estado de la admisión: solo recupera el recibo si ya
existe un marcador durable (`adoptionAdmission`) con estado terminal y
`context_digest` coincidente; en cualquier otro caso (admisión abierta, marcador
pendiente o estado discordante) aborta cerrado con diagnóstico accionable
(`adoption_receipt_unverifiable` o `adoption_outcome_uncertain`) para que el
operador verifique el recibo en custodia y los cercos antes de reintentar. Cualquier
recibo `schema_version: 1` que porte un campo `context_digest` se rechaza bajo la
misma regla porque ese híbrido solo lo emitió un commit intermedio no fusionado
de la PR #172 y nunca existió en la rama base ni en despliegues.

Al recuperar un resultado `adopted-offline` de cualquiera de los dos
caminos, se vuelve a aplicar la auditoría de principales, permisos, ACL y
unidades de la certificación inicial. La admisión permanece cerrada si
la auditoría falla, incluso cuando los inodos y las cachés siguen intactos.

Los intentos de adopción pendientes (`admission-closed` con
`A<operation_id>P<context_digest>` o artefactos intermedios en custodia, incluido
un manifiesto `adoption-cache-build-<operation_id>.json` anterior con árboles
en `custody/build/bootstrap-cache` y `custody/tmp` sin descriptor
`adoption-build-<operation_id>.json`) **no admiten reanudación ni rollback
entre versiones**. Todo intento pendiente debe completarse (`adopted-offline`) o
revertirse (`rolled-back-offline`) con el checkout y descriptor de la release
fijada que lo inició antes de actualizar la release o cambiar `release_sha`. El
controlador nuevo rechaza continuar un intento pendiente de otra release o sin
pin de workspace (`adoption_context_changed` o `adoption_cache_uncertain`) sin
modificar `runtime_root` ni eliminar `custody/build` y `custody/tmp`.

#### Contrato mínimo de rollback y elección entre los dos caminos de adopción

El operador dispone de dos modalidades explícitas e incompatibles entre sí para
un mismo `operation_id`, vinculadas al intento en
`custody_root/adoption-attempt-<operation_id>.json`:

- **Árbol nuevo (`<legacy-root>` o `--new-tree <legacy-root>`):** copia adjuntos
  validados desde `legacy_root` hacia un `storage` ausente en `runtime_root`
  y mantiene `legacy_root` intacto sin modificar ni truncar durante la ventana
  offline. Debe elegirse cuando el destino `runtime_root` se aprovisiona limpio
  o separado del servidor previo, cuando `runtime_root` y `custody_root`
  comparten montaje pero `<quarantine>` queda en otro montaje, o cuando la
  instalación no requiere conservar el árbol físico de `storage`. Exige que
  `custody_root` y `runtime_root` residan en el mismo montaje Linux (sin
  submontajes bajo ninguna de ambas raíces) porque tanto `storage` como
  `bootstrap-cache` se publican desde custodia mediante
  `renameat2(RENAME_NOREPLACE)`; esta compatibilidad se valida en el preflight
  antes de cerrar la admisión.
- **Adopción *in situ* (`--in-place <quarantine> <backup-root>`):** conserva el
  árbol `runtime_root/storage` existente y sus inodos sin copiar adjuntos ni
  duplicar archivos. Exige que `runtime_root` sea todavía `ctl:ctl` `0700` con
  `tmp` ya aprovisionado por `root` como `rt:rt` `0700` y sin `bootstrap-cache`,
  que `custody_root` y `runtime_root` residan en el mismo montaje Linux (sin
  submontajes bajo las raíces protegidas) para publicar `bootstrap-cache` por
  `renameat2`, y que `<quarantine>` sea un directorio `ctl:ctl` `0700` bajo un
  padre `root` en el mismo montaje cuando existan checkpoints históricos que
  retirar. Si `custody_root` y `runtime_root` están en montajes distintos,
  cualquier submontaje bajo las raíces o `<quarantine>` incompatible se rechazan
  en el preflight antes de cerrar la admisión, retirar checkpoints o alterar
  permisos. Ejecuta,
  bajo `runManagedAdoption`: retiro de checkpoints por descriptor hacia
  `<quarantine>` (`retireLegacyCheckpoints` +
  `adoption-checkpoints-retired-<id>.json`), diario previo de permisos
  (`adoption-permissions-<id>.json`) seguido de la transición gradual hacia
  `ctl:rt` (`environment`/`releases` `0750`/`0640`, `storage`/`cache`
  `2770`/`0660`, y `runtime_root` `0750` al final), regeneración del checkpoint,
  cachés protegidas en `bootstrap-cache`, certificación (`adoption-certified-<id>.json`
  con `permissions_sha256`), reconocimiento (`acknowledgeInPlaceAdoption`, que
  retira `adoption-checkpoints-retired-<id>.json` conservando el diario de
  permisos para auditoría y rollback previo al arranque) y handoff terminal.

Ante un fallo tras cerrar la
admisión (`admission-closed` con `A<operation_id>P<context_digest>`), el
comando `scripts/platform/adoption/cli.mjs rollback` ejecuta con la misma
modalidad y destinos un retroceso idempotente serializado bajo el bloqueo de
custodia:

1. **Verificación de propiedad y diario durable previo.** Antes de borrar ningún
   directorio ni revertir permisos en `runtime_root`, `ctl` inspecciona la etapa
   alcanzada y fija en `custody_root/adoption-rollback-<operation_id>.json`
   (`ctl:ctl`, `0600`) el modo del intento (`new-tree` o `in-place`). En
   `new-tree` registra dispositivo/inodo de `runtime_root/storage` (solo si queda
   acreditado por `.imported`, `.published` o `adoption-certified-<operation_id>.json`
   del mismo intento) y de `runtime_root/bootstrap-cache` (solo si queda
   acreditado por `adoption-cache-build-<operation_id>.json` y el registro de
   dispositivo/inodo `adoption-cache-<operation_id>.published`). En `in-place`
   fija `storage: null` (nunca borra el `storage` vivo), comprueba cuando
   existe `adoption-permissions-<operation_id>.json` que su inventario coincida
   con dispositivo/inodo de `runtime_root/storage` y registra su huella SHA-256
   en `permissions_journal`, o exige si el diario de permisos aún no existe que
   `runtime_root` continúe `ctl:ctl` `0700` sin `bootstrap-cache`. Si existe un
   árbol sin prueba de propiedad para `<operation_id>`, si se intenta revertir
   con otra modalidad o argumentos distintos, o si la operación ya concluyó como
   `adopted-offline`, aborta cerrado sin borrar datos.
2. **Restauración por etapa irreversible.**
   - *Camino `new-tree`:* retira por descriptores `runtime_root/storage` y
     `runtime_root/bootstrap-cache` verificando dispositivo/inodo, propietario,
     grupo y modos antes de desvincular cada entrada, aceptando tanto
     `.imported`/`.published` como `adoption-certified-<operation_id>.json`.
   - *Camino `in-place`:* conserva `runtime_root/storage` intacto; si se
     publicó `bootstrap-cache`, lo retira por descriptores; si existe
     `permissions_journal`, revierte primero `runtime_root` y después los
     subárboles y archivos en orden inverso a sus `uid/gid/mode` originales
     registrados en `adoption-permissions-<operation_id>.json`, recuperando
     estados intermedios tras un corte (`directory-group-applied`); y excluye
     estrictamente `<quarantine>` del rollback (el material histórico retirado no
     se devuelve a `storage` ni se elimina).
   - En ambos caminos retira únicamente los artefactos de custodia del intento
     (`adoption-storage-<id>*`, `adoption-checkpoints-retired-<id>*`,
     `adoption-permissions-<id>*`, `adoption-cache-<id>`,
     `adoption-checkpoint-<id>*`, `adoption-cache-build-<id>*`,
     `adoption-certified-<id>*`, `build/` y `tmp/`), conservando
     `adoption-attempt-<id>.json` y el diario `adoption-rollback-<id>.json`.
3. **Diario terminal, reanudación y reintento.** Un corte durante el rollback
   reanuda leyendo `adoption-rollback-<operation_id>.json` y omite los árboles o
   permisos ya restaurados sin repetir borrados. Al completar la limpieza, avanza
   el marcador a `A<operation_id>R<context_digest>`, emite
   `adoption-outcome-<operation_id>.json` con estado `rolled-back-offline` (más
   los pasos `next_steps` para rehabilitar el perfil legado si el operador
   decide volver a él) y reabre `admission-closed`. Un nuevo intento de adopción
   requiere un `operation_id` nuevo y encuentra `runtime_root` y la admisión en
   su estado previo consistente (salvo los checkpoints históricos ya separados
   en cuarentena).

Bajo esa exclusión se
provisiona un árbol nuevo y se incorporan solo datos validados ajenos al
subárbol reservado, o se retira ese subárbol del árbol existente antes de
habilitar el grupo compartido o conceder acceso a `rt`. El retiro por handles
queda bajo un padre privado inaccesible a `rt`, fuera de raíces activas y de
respaldo. Esa separación se verifica por identidad del objeto abierto
(dispositivo e inode de las raíces y de los ancestros de la cuarentena) y por
relaciones de montaje, no por cadenas de ruta: el montaje de cada objeto
abierto se identifica por su mount ID (`mnt_id` de `/proc/self/fdinfo`) y se
localiza en `/proc/self/mountinfo` (dispositivo y directorio dentro del sistema
de archivos). Se rechaza una cuarentena que sea un bind mount o alias de una
raíz protegida, de un directorio interior o que la contenga. Restricción
explícita del perfil Linux de M1: no puede haber NINGÚN montaje, visible u
oculto, con punto de montaje bajo la cuarentena o bajo runtime, custodia o
respaldo. Se comprueba sobre cada entrada de mountinfo, sin recorrer parent
IDs y comparando rutas por componentes; el punto de montaje de la propia
raíz está permitido. Si hay checkpoints que mover, se exige el mismo mount ID
para runtime y cuarentena antes del primer renombrado. Un montaje dedicado
debe contener ambas raíces en directorios separados. Si `runtime_root` es el
propio punto de montaje y la cuarentena queda fuera, se rechaza el traslado y
se indica la adopción con árbol nuevo. Un host exótico puede sufrir un falso
rechazo, que se acepta a cambio de no depender del cálculo de visibilidad. Las rutas deben ser
canónicas (cada raíz y la cuarentena coinciden con su `realpath`; se rechaza un
ancestro con enlace simbólico). La carrera de un montaje creado después de
leer mountinfo queda cubierta por la exclusión de escritores y el estado
offline, porque crear montajes exige privilegios, y por `EXDEV` en `renameat2`
al operar por descriptor. La comparación sin distinguir mayúsculas se aplica a cada
componente del prefijo, incluido `storage`, y se recorren todas las variantes
enumeradas que coinciden. El adaptador también busca cada componente canónico
desde el descriptor del padre, sin seguir enlaces ni cruzar montajes. Si Linux
resuelve un directorio intermedio que el listado no clasificó, se rechaza el
retiro. Tras los renombrados, solo `ENOENT` al buscar `checkpoints` en cada
padre recorrido certifica su ausencia. Esto incluye las equivalencias Unicode
que un directorio con casefold puede resolver fuera de la comparación léxica.
Si se conserva para diagnóstico, sigue siendo material no confiable
y nunca se usa para rollback. La revisión por componentes y aliases es la
misma que para respaldos y se repite antes del primer arranque. Los checkpoints
se regeneran en custodia desde la release verificada, validando el entorno y
el vínculo vigentes y reconstruyendo las cachés con entradas protegidas.

### Validación de DACL (Windows)

**Incremento diferido (fuera del criterio de cierre de #10).** Se conserva como
contrato para cuando se retome; no se implementa ni se ejecuta en M1.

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
2. **Credenciales, grupos y parada.** Preparar `rt` con un grupo extra en NSS: el
   preflight y el inicio deben fallar. Con la membresía correcta, iniciar HTTP
   y worker con las unidades reales desde un `ctl` que tiene un grupo
   suplementario de la otra instalación y un descriptor señuelo abierto.
   Comprobar `getent` y el campo `Groups:` de `/proc/<MainPID>/status` (exactamente
   `{gid(shared_group)}` para `rt` y `{gid(ctl), gid(shared_group)}` para
   `ctl`), los tres UID/GID, `NoNewPrivs` y los cinco conjuntos de capacidades.
   Verificar que no heredan el grupo ni el descriptor y que ese acceso falla.
   Una unidad con un usuario inexistente no debe arrancar PHP. Pedir parada
   normal y cancelación tras un arranque parcial. Un `ctl` de otra instalación,
   incluida una con prefijo común, no puede iniciar ni detener esas unidades.
   Un worker sintético crea un descendiente que ignora `SIGTERM`, abre un
   archivo de `storage`, abre otra sesión y sigue escribiendo cuando el
   proceso principal ya terminó. Una barrera confirma el progreso de esas
   escrituras con la unidad en `deactivating` y el cgroup poblado. En esa
   ventana se solicita respaldo por el flujo real y se exige que no alcance
   `pg_dump` ni lea `storage`. Tras el `SIGKILL`, la unidad debe quedar
   `inactive`, el slice con `populated 0` y el respaldo funcionar como `ctl`
   bajo la exclusión. Una variante de prueba con `SendSIGKILL=no` deja la
   unidad en `failed` con el cgroup poblado: la certificación debe rechazarla,
   lo mismo que un `/proc` montado con `hidepid`. Se comprueban además el
   rechazo de reintentos sin `start-limit-hit`, que `admission-closed` hace
   fallar un arranque manual, la reconciliación de un marcador residual tras
   un rollback, que se mantiene con un restore pendiente y que `rt` no puede
   crearlo ni borrarlo ni salir del cgroup.
3. **Entorno, descriptores y resultados.** Preparar un invocador con valores
   señuelo en `PATH`, temporales, variables PHP y un campo exclusivo del
   descriptor, y con un descriptor heredable a un archivo de custodia
   sintético. Confirmar que el descriptor estaba abierto y heredable en el
   invocador. Como `root`, inspeccionar `environ` y `fd` de HTTP, worker y
   consolas: se exige la proyección exacta, temporales propios utilizables y
   ausencia de rutas, valores y handles señuelo, incluso los aportados por
   `DefaultEnvironment=` del gestor. Falla si el hijo lee el
   señuelo por descriptor o ejecuta una herramienta desde el `PATH` inyectado.
   Para las consolas, `ctl` comprueba el arranque exitoso y una nueva
   ejecución antes de tomar el resultado del archivo del canal con
   `ExecMainStatus=0`. Falla si `ctl` o `rt` pueden sustituir ese archivo o su
   directorio, si un enlace simbólico plantado hace escribir fuera del canal o
   si se acepta un resultado sin estado de éxito.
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
7. **Autoridad de las unidades y `sudo`.** Instalar unidades, drop-ins,
   `sudoers` y binarios en sus rutas finales e intentar modificarlos,
   sustituirlos o crear drop-ins, incluidos ancestros, como `ctl` y `rt`. Un
   señuelo de carga en el entorno o checkout carece de efecto. Comparar
   `systemctl show` con la lista cerrada y fallar si una propiedad cambia, se
   añade un `EnvironmentFile`, un `ExecStartPre` o un prefijo `+`. Como `ctl`,
   intentar `systemd-run`, `restart`, `kill`, `status`, `edit`,
   `set-property`, comodines y unidades de otra instalación, incluida una con
   prefijo común (`a` frente a `ab`). Todas se deniegan. El control positivo
   inicia y detiene las unidades propias con el único mecanismo `sudo` final.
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

**Windows (diferido, fuera del criterio de #10; se ejecutaría en `windows-2025`)**:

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

- `root`, el administrador del host, PID 1 y la entrada de `sudoers` son la
  frontera confiable.
- El perfil Linux de M1 exige systemd (versión mínima fijada por el
  preflight) con cgroup v2 unificado. Los hosts sin systemd no se soportan en
  M1.
- Windows queda como **incremento diferido**, fuera del criterio de cierre de
  #10. Mantiene el perfil de desarrollo de cuenta única: control y runtime
  comparten SID y el runtime tiene el acceso del control a custodia. La
  validación de DACL por handle y el adaptador nativo no se entregan en M1, de
  modo que no se acredita aislamiento de archivos en Windows. Las cuentas
  separadas reales en Windows también quedan fuera de M1.
- Fuera de este ADR: comando público de respaldo, rotación de claves y
  unidades de producción. La activación offline pertenece a la PR #154.
- **Actualización con intento pendiente:** la adopción no soporta reanudación ni
  transición automática entre versiones. Un intento pendiente debe cerrarse
  (completado o revertido) con la release que lo inició antes de actualizar; si
  no se hace, el controlador actualizado lo rechaza sin alterar `runtime_root`
  ni borrar árboles de versiones previas (`custody/build` o `custody/tmp`).
- **Identidad del staging de custodia (seguimiento, fuera de esta PR):** en
  `import-storage.mjs` y `rollback.mjs`, los cortes del flujo normal ya escriben
  y sincronizan `adoption-storage-<operation_id>.record` antes de crear
  `adoption-storage-<operation_id>`. Sin embargo, la verificación de propiedad
  acredita el nombre, formato, instalación, intento y tamaño de la `.record` sin
  fijar dispositivo e inodo del directorio staging (`adoption-storage-<id>` ni
  el temporal `adoption-cache-<id>` previo a su publicación), de modo que una
  sustitución manual dentro de custodia conservando nombre y registro anterior
  no se distingue por inodo. Queda pendiente como seguimiento fijar dispositivo
  e inodo en un registro de asignación previo (como hace `build-workspace.mjs`) y
  conservar sin borrar cualquier objeto sin pin válido.

## Plan de implementación y coste

La opción aprobada es Linux con dos cuentas lanzadas por unidades systemd
fijas, recorrido anclado y recuperación SQL/publicación. Solo el adaptador
Linux es código nativo. Rangos de planificación en líneas propias, sin
fixtures, artefactos generados ni dependencias.

| Componente | Lenguaje y tamaño | Superficie de seguridad |
| --- | --- | --- |
| Aprovisionador, plantillas de unidad y `sudoers` Linux | Shell, unidades y `sudoers`, 200–350 líneas | Cuentas y grupos, propiedad de `root`, directivas de identidad y contención, entradas `sudo` exactas por instalación, slice, canal de resultados y directorio de admisión. Sin servicio residente. |
| Adaptador Linux | C, 350–650 líneas | `openat2` por syscall, recorrido anclado, tipos y metadatos, streams, publicación sin reemplazo y sincronización. Corre como `ctl`. |
| Integración de lifecycle, custodia y recibo | JavaScript y PHP/SQL, 500–900 líneas | Cliente de systemd, certificación de parada, preflight, vínculo del descriptor, permisos, exclusión, transición histórica, diario de recuperación y activación offline. |

El total estimado es **1 050–1 900 líneas** antes de pruebas. La revisión de
las directivas de unidad y del archivo `sudoers`, y las pruebas de
parada y recuperación, pesan más que el tamaño del código. El adaptador y la
verificación de DACL de Windows (C, 650–1 150 líneas) quedan diferidos.

Riesgo. El adaptador en C corre con el UID de `ctl`, cuya custodia es el
activo protegido, y es el único componente nativo. Compila con ASan y UBSan en
CI, se fuzzea con manifiestos y rutas hostiles y exige revisión de seguridad
independiente. El equipo no mantiene hoy código C, y la curva de aprendizaje
está incluida en la estimación. La seguridad de la contención descansa en la
semántica de systemd, que las pruebas fijan: una lista de propiedades exacta y
el fixture del descendiente. Una versión que cambie esa semántica debe fallar el
preflight. La mayor parte del riesgo que tenía el supervisor propio (C
privilegiado con cambio de UID y señalización) deja de existir.

### Build, distribución y procedencia

- Compilar el adaptador en `ubuntu-24.04` con GCC, headers UAPI de Linux y
  enlace dinámico con glibc, con advertencias como error y fixtures contra el
  binario del mismo SHA. Empaquetar el ELF x64 con SHA-256 y versión de
  release. ARM64 exige su build y pruebas propios antes de soportarse.
- El código propio se distribuye bajo [ADR-0013](0013-proprietary-commercial-licensing.md).
  Conforme a [ADR-0004](0004-licensing-and-provenance.md), registrar toolchain,
  flags y enlace efectivo del adaptador. Incluir en el SBOM el binario, glibc
  (LGPL, con enlace dinámico y posibilidad de reemplazo) y systemd y `sudo`
  como requisitos del host, con versión mínima y sin redistribuirlos. Registrar
  la procedencia y los avisos en `THIRD_PARTY_NOTICES`. Si se redistribuyera
  glibc, aplican las obligaciones de avisos, licencia y fuente. M1 no
  distribuye el runtime de Microsoft. El incremento Windows deberá hacerlo
  según ADR-0004 al retomarse.

[openat2](https://man7.org/linux/man-pages/man2/openat2.2.html) ·
[Licencia de glibc](https://github.com/bminor/glibc/blob/master/COPYING.LIB)

### CI y despliegue local

- En `core`, reservar **3–6 minutos adicionales** por ejecución aplicable:
  0,5–1 para compilar el adaptador, 1,5–3 para cuentas, unidades y lifecycle,
  1–2 para fallos de publicación reutilizando PostgreSQL y sus fixtures. Medir
  las primeras ejecuciones frente al límite actual de 40 minutos. Son
  estimaciones, sujetas al criterio de selección por cambios (ADR-0025). El
  job de Windows no cambia en M1.
- Linux local requiere `root` o `sudo` para aprovisionar, systemd con
  cgroup v2 unificado (versión mínima fijada por el preflight) y kernel 5.15 o
  superior, con `openat2` y renombrado sin reemplazo efectivos. `ctl` ejecuta
  respaldo y restore con sus permisos ordinarios y opera las unidades con
  `sudo` de comandos exactos. El preflight también corre en CI y falla si el kernel, el
  filesystem o systemd incumplen.

[Imagen Ubuntu 24.04 de Actions](https://github.com/actions/runner-images/blob/main/images/ubuntu/Ubuntu2404-Readme.md)

### Incrementos de PR

Seguimientos de la quinta revisión de #163 (N1 a N4: salto de línea en `cron.deny`, fallo de
adquisición frente a bloqueo retenido, propiedad del marcador en `runUnderExclusion` e
identidad del directorio de custodia): corregidos y verificados en la PR
`codex/APOLLO-021-custody-followups`; el gate `twoAccountProfileEnabled()` sigue en `false`
hasta el incremento 3.

La primera entrega del incremento 3 incorpora el ELF Linux x64, el protocolo
privado para recorrido y operaciones relativas a descriptores, y los fixtures
nativos con cuentas reales. Core compila el mismo código con GCC y con
ASan/UBSan y produce el paquete verificable por SHA. El vínculo SQL,
la exclusión en el flujo de respaldo y restauración, la adopción y la
publicación de cachés siguen pendientes de integración. La puerta del perfil
de dos cuentas permanece cerrada.

La entrega del recibo SQL admite asociar el manifiesto y la identidad del
candidato a la importación, exige la coincidencia del vínculo al certificar y
conserva la activación como operación posterior. El marcador persistente de
`keepClosed` protege el cierre offline ante reconciliaciones.

El incremento 3c cablea la exclusión al respaldo, restauración y activación.
Los registros `restore-journal`, `restore-sql-committed` y
`restore-published` avanzan el intento mediante renombrado atómico y
sincronización del directorio de custodia. Al reanudar, se continúa con el
respaldo cifrado original y la misma clave, y se verifica su manifiesto contra
la huella del recibo SQL. El adaptador vuelve a abrir y comprobar el mismo
árbol y limpia la extracción privada ligada al intento. El job `custody` ejerce
los tres cortes y la admisión con systemd, PostgreSQL 16 y principales reales.

La importación offline de `storage` (adopción, #170) sigue ese patrón con tres
registros bajo el bloqueo de custodia: `adoption-storage-<id>.record` antes de
crear el staging, `.published` con el dispositivo y el inodo del árbol antes de
publicarlo y `.imported`, el recibo de finalización, tras el rename. Los
registros se escriben con temporal, `flush` y rename, y se validan con una sola
definición compartida por la recuperación y la auditoría de principales (nombre,
formato, `installation_id`, intento y tamaño acotado). La auditoría solo exime el
staging con un registro válido y exige que el recibo valide. La importación nunca
retira el recibo: es la prueba de que el `storage` existente es el suyo, de modo
que un corte en cualquier paso se reanuda con el mismo árbol y el mismo intento
repetido es idempotente. Solo `acknowledgeImport()` lo retira, y el comando de
adopción (`scripts/platform/adoption/cli.mjs adopt`, que invoca
`scripts/platform/adoption/adopt.mjs` sobre `/usr/lib/apollo/apollo-custody-linux`
cuando `twoAccountProfileEnabled()` está habilitado) lo llama solo después de
completar la importación, la regeneración del checkpoint en custodia y la
certificación (`verifyInstallationUnits()`), dejando antes un registro durable
`adoption-certified-<operation_id>.json` (`ctl:ctl`, `0600`) en `custody_root`
ligado a `context_digest`, dispositivo/inodo de `storage` y huella SHA-256 del
checkpoint para permitir reanudar de forma idempotente un corte entre
certificación, reconocimiento y handoff sin perder la prueba de publicación. La
recuperación sincroniza antes el padre del destino (`runtime_root`), como hace el adaptador.

La ronda de revisión de #167 añade tres contratos. La propiedad del staging se
registra antes de crearlo: `restore-staging` (intento y `installation_id`) se
publica bajo el bloqueo de custodia antes de `restore-work` y
`restore-candidate`. Sin diario, un reintento que encuentra ese registro
comprueba la forma exacta del staging (`ctl:ctl` `0700`/`0600` para el trabajo,
`ctl:rt` `2770`/`0660` para el candidato), lo elimina por descriptores y
repite la preparación con la misma operación. Un staging sin registro tiene
origen desconocido y se rechaza. El registro se retira con el diario que lo
sustituye. Segundo, el adaptador acota los directorios, la profundidad y la
ruta por sesión y el restore recorre tres anclas (`storage/app/...`,
`restore-candidate/...` y `restore-work/extracted/storage/app/...`), de modo
que el backup rechaza al crearse la ruta que no cabe en la más larga (23 bytes
más), la profundidad que excede en dos niveles y los árboles con más de
`RESTORE_TREE_DIRECTORIES` directorios. Las constantes del adaptador viven en
`ADAPTER_LIMITS` y una prueba las coteja con `adapter.c`. La sesión reutiliza
el ID de un directorio ya registrado, que se vuelve a comprobar con `stat` y
con la identidad que verifica el adaptador en cada uso. Tercero, el plazo de 10
minutos es por orden del adaptador y no por sesión: el adaptador ocioso
durante el cifrado, el volcado o `pg_restore` no se mata, y tras cerrar la
entrada del adaptador hay un plazo de 30 s para que salga.

La segunda ronda de #167 fija otros cuatro contratos. El adaptador crea cada
entrada con modo `0700`/`0600` y aplica `ctl:rt` `2770`/`0660` después de
copiar los bytes. Hasta entonces la entrada tiene el grupo de su padre (`rt`
bajo el candidato, con el bit setgid en los directorios, es decir
`ctl:rt` `2700`/`0600`; `ctl:ctl` `0700` para el propio candidato, creado en
custodia). La limpieza del candidato acepta las tres formas por entrada,
porque una muerte a mitad de la copia deja una de las intermedias. El
motivo persistente del marcador se escribe cuando el respaldo abre, no antes.
Los registros de fase y el diario se retiran al completar la activación: se
publica `restore-retired-<restore_id>` y después se eliminan el diario y los
registros de fase; un restore nuevo que encuentra la traza termina la retirada,
y los registros de fase sin diario se aceptan como restos solo con esa traza.
La retirada de la extracción privada tiene sesión propia (cada sesión del
adaptador acota sus manejadores), con lo que el presupuesto de
`RESTORE_TREE_DIRECTORIES` (tres recorridos) también vale al reanudar. Los dos
caminos de adopción, la regeneración del checkpoint, la publicación de cachés
y la habilitación se reservan para los siguientes incrementos.

Una activación repetida decide su resultado nulo bajo el bloqueo de custodia,
dentro de la exclusión (opción `shortcut` de `runUnderExclusion`), y no antes:
una comprobación previa al bloqueo permitiría que una activación concurrente
completara y reabriera la admisión entre la lectura y el cierre. El plano de
control solo relee, durante un máximo acotado, la condición «sin otras
conexiones» de la política, porque es la única que se resuelve sola (el backend
de un proceso terminado sale de `pg_stat_activity` poco después de cerrar su
socket); el resto de condiciones y una conexión que persiste siguen rechazando.
El fixture copia al árbol del control también `apps/core/plugins` cuando
existe, porque los `files` del autoloader de Composer apuntan a él.

La entrega parcial 3d incorpora el paso interno de retiro por descriptores.
Requiere bloqueo de custodia, admisión offline persistente, ausencia de
procesos de los UID legados declarados y una raíz histórica todavía
`ctl:ctl` `0700`. Valida los nombres antes de mover los subárboles
históricos a un directorio privado separado de runtime, custodia y respaldo.
Cada renombrado comprueba el inode y sincroniza los padres sin reemplazar
un destino existente. Antes de certificar el éxito, incluso en un reintento
sin nada que mover, se sincronizan la cuarentena y cada padre de origen
recorrido, de modo que una caída entre `renameat2` y la sincronización no
deja un movimiento no durable. Un nuevo recorrido comprueba la ausencia del
prefijo reservado tras el retiro. La prueba aislada cubre un proceso con un archivo
abierto fuera de las unidades, variantes de mayúsculas, alias y continuación
tras una colisión.

La segunda entrega interna de 3d prepara un árbol de almacenamiento nuevo
con adjuntos validados. Copia desde los handles del árbol anterior al
candidato privado, excluye el prefijo reservado antes de abrirlo y publica
por descriptor sin reemplazo. Un candidato incompleto conserva su nombre
ligado al intento y el reintento falla offline. La regeneración bajo el
bloqueo verifica release, entorno y vínculo SQL y conserva un registro
privado inmutable por identificador. Si el archivo de preparación coincide
con los datos vigentes, el reintento continúa el renombrado sin reemplazo.
Si está incompleto o difiere, la instalación sigue offline.

Ambas modalidades de adopción (`--new-tree` e `--in-place`) comparten la ventana
administrada, la regeneración del checkpoint y la publicación de cachés
protegidas desde `apps/apollo/cache-build.php`, con el recibo certificado, el
rollback por etapa y el primer arranque integrado cubiertos por las suites de
aislamiento (`--adoption-cli` y `--adoption-first-start`). Antes de emitir o
reusar el handoff `adopted-offline`, `adopt.mjs` vuelve a comprobar release,
composición de Core y la huella viva de fuentes frente al manifiesto
certificado; ante una divergencia conserva cerrada la admisión. Si un archivo
staged del checkpoint queda parcialmente escrito dentro del intento, el
reintento valida que su contenido sea prefijo exacto del registro esperado antes
de reconstruirlo sin tocar el `storage` publicado. Con la evidencia completa
acreditada en laboratorio, el perfil Linux de dos cuentas queda **habilitado**
(`twoAccountProfileEnabled() === true`).

| Orden | Entrega y dependencia | Esfuerzo relativo |
| --- | --- | --- |
| 1 (aceptado parcialmente) | Tras integrar las PR vigentes de #10, en particular #154 para los recibos, añadir principales, modos, validación de cachés protegidas en el bootstrap y reserva del subárbol histórico en respaldo y restauración. El perfil de dos cuentas permanece bloqueado y se conserva el comportamiento del perfil de una cuenta. | Medio, 2–4 días de ingeniería. |
| 2 | Sobre 1, incorporar el aprovisionador, las unidades fijas, `sudoers`, el cierre de admisión y la certificación de parada. Acreditar identidades, privilegios, el descendiente escritor y la exclusión de escritores legados requerida para adoptar instalaciones con checkpoints existentes. Incorporar el entorno protegido de generación de cachés. | Medio, 3–6 días. |
| 3 | Sobre 2 y #154, incorporar el adaptador Linux y el vínculo SQL/publicación. Completar ambos caminos de adopción, incluido el retiro por handles y la regeneración del checkpoint en custodia. Verificar y publicar las cachés generadas en el entorno protegido. Probar la transición con el fixture del perfil anterior, el recorrido, la restauración y la reanudación con inyecciones de fallo antes de habilitar el perfil de dos cuentas. | Alto, 4–7 días. |
| Diferido | Adaptador y DACL Windows, empaquetado y procedencia por plataforma, sobre 3. No bloquea #10. | Alto, 4–8 días, con la mayor incertidumbre de estimación. |

Total para el cierre de #10: **9–17 días de ingeniería**, con pruebas y revisión
técnica por incremento. El supervisor propio costaba 14–26 días, aunque esa
cifra incluía Windows. En días la diferencia es moderada (1–2 días menos en el
incremento 2). El ahorro principal es la superficie privilegiada propia y su
revisión. La integración final de #10 exige evidencia cruzada en CI del mismo
SHA.

## Consecuencias

- Se provisionan dos cuentas y un árbol de permisos por instalación en Linux, y
  el deploy deja de ser un solo proceso con una identidad.
- Linux exige systemd (cgroup v2) para el perfil de M1 y unidades fijas aprovisionadas por `root`. Windows y su adaptador de DACL quedan como incremento diferido.
- La implementación afecta las unidades, los consumidores PHP, la preparación de
  release y caché, el descriptor, respaldo y restauración, los verificadores y
  `tests/isolation/` con sus jobs de CI.
- En Linux, un runtime comprometido queda sin acceso a los secretos de control
  y sin permiso para modificar su configuración o los ejecutables del control.
- La implementación va en los incrementos anteriores, después de las PR
  vigentes de #10 que tocan `tests/isolation/` y `scripts/platform/backup/`.
  Hasta entonces el perfil
  actual de cuenta única, descrito en `operator-backup-restore.md`, sigue vigente.
