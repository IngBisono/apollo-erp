# ADR-0027: Principales por instalación y custodia del respaldo

- Estado: decisión aprobada; implementación pendiente
- Fecha: 2026-12-02
- Decisor: mantenedor (Javier)
- Referencia: issue #10 (brecha B4); complementa ADR-0003 y ADR-0015

## Contexto

ADR-0003 fija una instalación dedicada por operador y ADR-0015 deja abierto el
destino de hosting. El código actual prueba la topología lógica (raíces
disjuntas, claves, roles SQL), pero no principales del sistema operativo. El
análisis de B4 encontró dos hallazgos y un límite:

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
  `storage` y `cache`, y no tiene acceso a los secretos del control.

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

- Linux: `control: {user, uid, group, gid}` y `runtime: {user, uid, group, gid}`,
  más el grupo compartido `shared_group` (el grupo primario de `rt`). Los UID y
  GID deben ser distintos de los de cualquier otra instalación y de `root`.
- Windows: `control: {sid}` y `runtime: {sid}` (puede coincidir en el perfil de
  cuenta única; se declara explícitamente).
- Falla cerrado: faltante, duplicado entre instalaciones o `rt` miembro de un
  grupo ajeno a su instalación. El verificador reutiliza `assertPhysicalPath`.

### Propiedad y modos (Linux)

| Ruta | Propietario | Modo | Acceso de `rt` |
| --- | --- | --- | --- |
| `runtime_root` | `ctl:rt` | `0750` | recorrer |
| `environment/` | `ctl:rt` | `0750` | leer |
| `environment/.env.apollo` | `ctl:rt` | `0640` | leer, no modificar |
| `storage/`, `cache/` | `ctl:rt` | `2770` (setgid) | leer y escribir |
| checkout y vendor | `ctl:ctl` | `0755` | solo lectura |
| directorio de custodia `custody_root` | `ctl:ctl` | `0700` | ninguno |

`custody_root` queda fuera de `runtime_root` y del repositorio. Contiene el
descriptor, el JSON de credenciales del control, la clave de respaldo y los
checkpoints (que salen de `storage/app/private/checkpoints`). Comparte el grupo
solo lo que `rt` debe escribir: `storage` y `cache`. Ningún secreto es legible
por grupo ni por otros. `TMPDIR` del runtime es privado por instalación
(`cache/tmp`) y no el del host.

### Lanzamiento y verificación de identidad

- **Linux**: el supervisor de control lanza HTTP y worker con
  `spawn({uid: rt.uid, gid: rt.gid})` (requiere privilegio del supervisor,
  p. ej. `CAP_SETUID`; en la prueba, el runner con `sudo`). Antes de lanzar y
  tras iniciar, comprueba el UID y GID efectivos del proceso hijo. En
  producción el lanzamiento real se delegará a unidades de servicio, fuera de M1.
- **Windows**: no se cambia de cuenta. Un verificador comprueba, por SID, que la
  DACL de `runtime_root` y de `custody_root` está protegida, y que solo el SID de
  control (y el de runtime en `storage` y `cache`) tiene acceso. Es el patrón de
  `owner-policy-windows-fixture.ps1`. No demuestra acceso efectivo entre cuentas.

### Restauración

La restauración corre como `ctl`, que debe ser el propietario de `runtime_root`
(el control actual en `backup/operator.mjs` sigue válido). Los modos de
`backup/files.mjs` pasan a ser parámetros del perfil: directorios y archivos
bajo `storage` se crean con `2770` y `0660` y el grupo `rt`, para que el runtime
los lea tras restaurar. Nada de lo restaurado fuera de `storage` se abre al
grupo; los secretos nunca se restauran en `rt`. La clave de respaldo la entrega
el control desde `custody_root` y no existe en una ruta accesible para `rt`.

### Plan de pruebas

**Linux (CI, `ubuntu-24.04`, `tests/isolation/`)**: el job crea con `useradd`
las cuentas de dos instalaciones, A y B, y lanza HTTP y worker como `rt` con
identidad real. Controles positivos y negativos:

- `rt-A` lee y escribe `storage` y `cache` propios y lee su `.env.apollo`.
- `rt-A` no lee ni escribe en B (storage, entorno, caché) ni modifica su propio
  `.env.apollo` ni el descriptor.
- `rt-A` no lista ni lee `custody_root` de A: ni credenciales, ni clave, ni
  checkpoints; no puede hacer ptrace al control.
- `ctl-A` ejecuta backup y restore reales contra el PostgreSQL del job y los
  archivos restaurados son legibles por `rt-A` y no por `rt-B`.
- Prueba del verificador: propietario, modo y ACL incorrectos fallan cerrado.

**Windows (CI, `windows-2025`)**: fixtures sintéticos de DACL por SID; casos de
DACL heredada, SID ajeno con acceso y SID ausente deben fallar.

### Límites documentados

- `root` y el administrador del host son la frontera confiable.
- En Windows el perfil sigue con una cuenta y no impide que un runtime
  comprometido lea los secretos de control; solo impide el acceso de otras
  cuentas. Cuentas separadas reales en Windows quedan fuera de M1.
- Fuera de M1: comando público de respaldo, rotación de claves, unidades de
  servicio de producción y activación tras restaurar.

## Consecuencias

- Se provisionan dos cuentas y un árbol de permisos por instalación en Linux, y
  el deploy deja de ser un solo proceso con una identidad.
- Se modifican `lifecycle/http.mjs`, `worker.mjs`, `deploy.mjs` (checkpoints),
  `runtime-launcher.mjs` (`TMPDIR`), `backup/files.mjs` (modos), el descriptor y
  un nuevo módulo de verificación, más `tests/isolation/` y el job de CI.
- Un RCE en HTTP o worker pierde la capacidad de modificar su configuración y de
  leer secretos de control.
- La implementación va en una PR posterior a las PR vigentes de #10 que tocan
  `tests/isolation/` y `scripts/platform/backup/`. Hasta entonces el perfil
  actual de cuenta única, descrito en `operator-backup-restore.md`, sigue vigente.
