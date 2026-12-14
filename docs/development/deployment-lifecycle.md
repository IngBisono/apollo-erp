# Lifecycle local dedicado — APOLLO-024

Apollo dispone de un perfil operativo **API de plataforma M1**, local y dedicado
por operador. Es válido para preview/staging en loopback; no instala una compañía
real, no activa hosting, SMTP externo, producción ni los módulos empresariales
completos de Aureus. Travel Easy sigue siendo la fuente operativa oficial.

El lifecycle disponible usa una sola cuenta cuando el descriptor no declara
`principals`. Windows también acepta `principals.control.sid` y
`principals.runtime.sid` explícitos e iguales. En ese perfil, control y runtime
comparten acceso a custodia. La verificación de DACL por objeto queda diferida.

Para el perfil Linux de [ADR-0027](../decisions/0027-installation-principals-and-custody.md),
`deployment.json` reside en `custody_root`. El bloque `principals` declara
`control` y `runtime` con `user`, `uid`, `group` y `gid`, más
`shared_group` con el nombre del grupo primario de runtime. El bloque `units`
declara `http`, `worker`, `about_pre`, `about_rollback`, `observe`,
`observe_evaluate` y `slice`, con un identificador alfanumérico común.
El verificador coteja NSS y las credenciales de control, exige propietarios y
modos de los árboles y revisa ACL de acceso y por defecto. Para el temporal
privado de runtime, el control comprueba la raíz `tmp`; sus descendientes
requieren una inspección bajo la identidad autorizada.

La proyección PHP del perfil Linux exige los cinco artefactos en
`runtime_root/bootstrap-cache` antes de inicializar Laravel. La caché de datos
es independiente. El launcher de cuenta única bloquea los descriptores Linux
con dos principales. Los pasos internos de retiro por descriptores,
importación de adjuntos a un árbol nuevo y regeneración del checkpoint se
ejercen con cuentas Linux reales. El checkpoint registra la huella de la
release, el entorno vigente y el vínculo PostgreSQL bajo admisión offline.
El paso interno de publicación compara los cinco artefactos con las huellas
del build protegido, prepara el directorio completo en custodia y lo mueve
por descriptor sin reemplazar un destino existente. La operación que reúne
estos pasos debe certificar el retiro de lanzadores y credenciales legados,
generar las cachés en el entorno protegido y comprobar el primer arranque.
Acreditada la transición completa y su primer arranque integrado en laboratorio,
`twoAccountProfileEnabled()` devuelve `true` y habilita la operación del perfil
Linux de dos cuentas (sin abrir el lanzador legado `prepareDeployment()`, que
sigue rechazando descriptores de custodia).

### Ventana administrada para la adopción Linux

1. El administrador del host inventaría todos los UID que ejecutan el perfil
   anterior y sus vías de arranque y credenciales. Incluye servicios, timers,
   sockets, unidades de usuario, cron, programadores externos, scripts y
   credenciales de ejecución. Detiene y enmascara de forma persistente las
   unidades de sistema legadas. Retira los archivos dedicados de cron, los
   lanzadores y las credenciales. Para una entrada en un archivo compartido
   o un crontab inaccesible a `ctl`, enmascara el programador que la ejecuta
   durante la ventana y retira la entrada antes de rehabilitarlo. Revoca los
   accesos que permitan volver a ejecutar el perfil anterior. La cuenta de
   control conserva únicamente el acceso necesario para el intento.
2. Guarda el valor de `/proc/sys/kernel/random/boot_id`, reinicia el host con
   el arranque anterior deshabilitado y valida el inventario en el arranque
   nuevo. Instala `/etc/apollo/<token>/adoption-window.json` como archivo
   regular root:root, modo 0644, bajo un directorio protegido. No incluye
   contraseñas ni contenido de credenciales. El documento contiene
   `schema_version` (1), `installation_id`, `operation_id` (UUID del
   intento), `previous_boot_id`, `boot_id`, `runtime_role` (rol SQL legado que se
   mantiene en el perfil nuevo), `legacy_uids` (UID numéricos),
   `masked_units` (nombres completos de unidades persistentes) y
   `absent_paths` (rutas absolutas que `ctl` puede verificar como ausentes).
   El administrador certifica el inventario completo, incluidos los puntos
   de entrada fuera de systemd. Si alguna vía no se puede aislar o verificar,
   no entrega la constancia.
3. El administrador de PostgreSQL mantiene el rol de aplicación sin LOGIN
   ni sesiones según el procedimiento de
   [respaldo y restauración](operator-backup-restore.md#adopción-con-ventana-administrada).
   Ambos administradores mantienen sus cercos entre reintentos. `ctl`
   rechaza una constancia de otro intento o arranque, una unidad activa o
   sin máscara persistente, una ruta presente o ilegible, cualquier proceso
   de un UID legado salvo el propio proceso de control y una sonda SQL fallida.
   Las cuentas legadas que sigan en NSS deben quedar con shell no interactiva
   y sin linger. El administrador revoca por separado claves y accesos externos.
   En un rechazo inicial no cierra la admisión. En un rechazo posterior
   conserva el marcador y el progreso de la operación. Reanuda con el mismo
   `operation_id`; una constancia de otro intento no puede tomar el marcador.
   Si queda un marcador antiguo o incompleto sin ID o digest válido,
   conserva los cercos y reconcilia el estado con los administradores
   antes de abrir la admisión.
   Para importar a un árbol nuevo, prepara el descriptor en custodia, el
   entorno runtime protegido y la conexión de control antes de publicar
   `storage`. Deja ese destino ausente. El descriptor, el entorno runtime y
   el binding de PostgreSQL son las fuentes del contexto verificado antes
   de importar. El controlador sincroniza su digest con el UUID del intento
   en el marcador antes de la primera etapa. Vuelve a comprobar ese contexto
   después de publicar y en cada reintento, incluso si la importación quedó
   publicada y la adopción sigue pendiente. Si difiere, conserva tanto el
   marcador como el recibo de importación. Una nueva constancia de arranque
   permite reanudar si confirma el mismo inventario. El importador valida
   el origen y el destino por separado.

   Los puntos de entrada de operador para ejecutar o revertir esta transición son:

   ```text
   node scripts/platform/adoption/cli.mjs adopt <descriptor-absoluto> <control-json-privado> <operation-id> <legacy-root-absoluto>
   node scripts/platform/adoption/cli.mjs adopt <descriptor-absoluto> <control-json-privado> <operation-id> --new-tree <legacy-root-absoluto>
   node scripts/platform/adoption/cli.mjs adopt <descriptor-absoluto> <control-json-privado> <operation-id> --in-place <quarantine-absoluto> <backup-root-absoluto>
   node scripts/platform/adoption/cli.mjs rollback <descriptor-absoluto> <control-json-privado> <operation-id> <legacy-root-absoluto>
   node scripts/platform/adoption/cli.mjs rollback <descriptor-absoluto> <control-json-privado> <operation-id> --new-tree <legacy-root-absoluto>
   node scripts/platform/adoption/cli.mjs rollback <descriptor-absoluto> <control-json-privado> <operation-id> --in-place <quarantine-absoluto> <backup-root-absoluto>
   ```

   El operador elige **árbol nuevo** (`<legacy-root-absoluto>` o `--new-tree`)
   cuando provisiona un `runtime_root` limpio con `storage` ausente (o cuando
   `runtime_root` y `custody_root` comparten montaje pero `<quarantine-absoluto>`
   está en otro sistema de archivos), e **in situ** (`--in-place <quarantine-absoluto> <backup-root-absoluto>`)
   cuando desea conservar el árbol `runtime_root/storage` existente y sus
   inodos sin copiar adjuntos; ambos caminos exigen que `custody_root` y
   `runtime_root` residan en el mismo montaje Linux (sin submontajes bajo esas
   raíces) porque `storage` y `bootstrap-cache` se publican desde custodia con
   `renameat2(RENAME_NOREPLACE)`, y el camino *in situ* exige además `runtime_root` aún en
   `ctl:ctl` `0700` con `tmp` en `rt:rt` `0700`, todos los directorios requeridos
   de `storage` presentes, sin `bootstrap-cache`, y
   `<quarantine-absoluto>` (`ctl:ctl` `0700`, padre root y en el mismo montaje
   si hay checkpoints legados). Con `twoAccountProfileEnabled()` habilitado
   (`true`), `adopt` usa `/usr/lib/apollo/apollo-custody-linux`
   bajo `runManagedAdoption` para: vincular la modalidad elegida (`new-tree` o
   `in-place`), sus rutas y `context_digest` al intento
   (`adoption-attempt-<operation_id>.json`), ejecutar o bien la importación sin
   reemplazo a un destino nuevo (`importLegacyStorage`) o bien el retiro de
   checkpoints por descriptor a cuarentena (`retireLegacyCheckpoints` +
   `adoption-checkpoints-retired-<operation_id>.json`) y la transición reversible
   de permisos registrada en `adoption-permissions-<operation_id>.json`
   (dejando el cambio de `runtime_root` a `0750` para el final), regenerar y
   verificar el checkpoint en custodia (`regenerateCustodyCheckpoint`, validando
   release, composición Core, entorno y vínculo SQL), generar y verificar en
   custodia las cinco cachés de Laravel mediante `apps/apollo/cache-build.php`
   antes de publicar `bootstrap-cache` (`buildAdoptionCaches` y
   `publishAdoptionCaches`), certificar principales, unidades y propiedades
   (`verifyInstallationUnits`) persistiendo `adoption-certified-<operation_id>.json`
   junto con `.imported` o `permissions_sha256`, completar el reconocimiento
   (`acknowledgeImport()` retirando `.imported`, o `acknowledgeInPlaceAdoption()`
   retirando `adoption-checkpoints-retired-<operation_id>.json` y conservando el
   diario de permisos), volver a verificar release, Core y huella viva de
   fuentes frente al manifiesto certificado, y publicar el handoff terminal
   (`adoption-outcome-<operation_id>.json`) antes de levantar su marcador de
   admisión. Ante un corte en cualquier frontera (incluido un staged de
   checkpoint parcialmente escrito que sea prefijo exacto del esperado o un
   cambio parcial `directory-group-applied` de permisos), reanudar con el mismo
   comando e idéntica modalidad completa la transición sin repetir efectos.

   Si la transición falla tras cerrar la admisión (`admission-closed`), `rollback`
   ejecuta bajo `runManagedAdoption` la verificación de modalidad y propiedad de
   los árboles publicados (o de `adoption-permissions-<operation_id>.json` en
   `in-place`), graba `adoption-rollback-<operation_id>.json` en custodia antes de
   modificar nada, retira por descriptores `storage` (solo en `new-tree`),
   `bootstrap-cache` y los artefactos de custodia del intento; en `in-place`
   conserva `storage`, restaura desde `adoption-permissions-<operation_id>.json`
   los permisos legados (primero `runtime_root` y después los subárboles en
   orden inverso) y excluye `<quarantine-absoluto>` del rollback; registra
   `rolled-back-offline` y reabre la admisión. Un rollback interrumpido se
   reanuda con el mismo comando sin repetir efectos; un reintento posterior de
   adopción requiere un `operation_id` nuevo.

4. Una vez certificada la adopción, el administrador de PostgreSQL restituye
   LOGIN y el administrador del host inicia el perfil nuevo con las vías
   legadas retiradas. Si el resultado auditado es rollback completo, el
   administrador del host restituye las vías legadas verificadas y reanuda
   el perfil anterior después de que PostgreSQL restituya LOGIN. El resultado
   y los pasos siguientes constan en `adoption-outcome-<operation_id>.json`
   dentro de custodia. Espera el resultado del comando y comprueba que se
   levantó el marcador antes de actuar sobre ese registro. Si el proceso se
   interrumpe mientras prepara el recibo, el reintento usa el resultado
   terminal durable y vuelve a publicar el recibo sin repetir las etapas
   si coincide el digest del contexto. Si cambió, la admisión queda cerrada
   hasta recuperar el contexto verificado.

### Unidades systemd, `sudo` y admisión (incremento 2)

El artefacto `custody-linux-x64-<SHA>` de Core corresponde al checkout probado.
Incluye el ELF con enlace dinámico, `SHA256SUMS`, SBOM y evidencia de build.
El destino soportado para esta entrega es Ubuntu 24.04 x64 con systemd 255 o
superior, kernel 5.15 o superior y las primitivas verificadas del filesystem.
El binario corre con la cuenta de control y sus permisos ordinarios. Con la
transición completa desde el perfil anterior, la publicación de cachés y el
primer arranque integrados en laboratorio, el perfil Linux de dos cuentas queda
habilitado (`twoAccountProfileEnabled() === true`), manteniendo cerrado el
lanzador legado `prepareDeployment()` para descriptores de custodia.

Un cierre conservado por `keepClosed` registra un motivo persistente en el
marcador. La reconciliación conserva ese marcador aunque falte el veredicto
del diario o el resultado sea negativo. La activación confirmada es quien
puede liberar la admisión bajo el bloqueo.

`scripts/platform/provision-installation.sh --node NODE --descriptor FILE --host FILE`
es el aprovisionador de `root`, sin servicio residente. Debe ejecutarse desde
una copia de este árbol que pertenezca a `root`, sin enlaces simbólicos ni
escritura para grupo u otros en el árbol o sus ancestros. Valida la copia
antes de cargar el renderizador con Node. Antes de invocarlo, `root` prepara
copias de `--descriptor` y `--host` en directorios de su propiedad. El
renderizador exige archivos regulares de `root` y ancestros de `root`, todos
sin enlaces simbólicos ni escritura para grupo u otros. Cada archivo se lee
desde el descriptor abierto y verificado.

El aprovisionador serializa las altas en el host y reserva el token, el
`installation_id` y los nombres e IDs de usuarios y grupos en
`/etc/apollo/.identities/<u>.json`, accesible a `root`. Se puede repetir el
aprovisionamiento de una identidad registrada. Las colisiones y los recursos
preexistentes sin un registro para ese token se rechazan. Crea o verifica cuentas y
grupos (membresía exacta, shell `nologin`, sin linger, `cron` ni `at` para
runtime), `/var/lib/apollo/<u>` (`ctl:ctl` 0750), el canal
`/var/lib/apollo-results/<u>` (`root:ctl` 0750, archivos 0640), el slice, una
unidad fija por HTTP, worker y consola, `/etc/sudoers.d/apollo-<u>` (0440,
validado con `visudo -c`) y `/etc/apollo/<u>/host.json`. El perfil de host
(`schema_version`, `path`, `exec`, `other_roots`) lo aporta `root`:
`exec` fija el comando absoluto que `/usr/bin/env -i` arranca con la lista
cerrada de variables. `other_roots` contiene las raíces
que cada unidad declara inaccesibles. Los ejecutables y las entradas de
`path` deben resolver a rutas de `root`, con ancestros protegidos contra
escritura de grupo u otros. Si hay un crontab o trabajos `at` de runtime,
el aprovisionador devuelve `runtime_crontab_present` o
`runtime_at_jobs_present`. `root` debe retirarlos antes de repetir la operación.
Al añadir una instalación hay que volver a
aprovisionar las existentes con la nueva raíz. Las unidades, el sudoers y el
perfil se generan con las funciones de `scripts/platform/systemd-profile.mjs`;
`ctl` deriva el valor esperado con las mismas y
`verifyInstallationUnits` (`scripts/platform/systemd-client.mjs`) compara
archivos byte a byte, la lista cerrada de `systemctl show`, las aserciones por
D-Bus (systemd 255 las muestra como `[unprintable]`), `sudo -n -l` y el canal
de resultados. `startUnit` falla con `admission_closed` si existe el marcador
y verifica la identidad y las propiedades de HTTP y worker tras el arranque.
Un único bloqueo de custodia por instalación (`scripts/platform/custody-lock.mjs`,
`flock` exclusivo sobre el directorio `custody_root`) gobierna la admisión:
`closeAdmission` y `openAdmission` exigen su asa, `runUnderExclusion` lo toma
antes de cerrar y lo suelta tras reabrir (sin él falla con `custody_locked`, o
espera `lockWaitMs`), y `reconcileAdmission` lo toma sin bloquear y relee el
diario ya bajo el bloqueo: si otro proceso lo tiene (`custody_locked`), conserva el
marcador y, sin él o con un diario pendiente, falla con `admission_closed`; un fallo
de adquisición distinto es `custody_unavailable`. `runUnderExclusion` acepta
`journalPending` y `keepClosed` y retira solo el marcador que cerró o que la
reconciliación declaró residual. El respaldo del perfil Linux consulta el
recibo pendiente bajo ese mismo bloqueo, después de certificar la parada
(`verdictAfterStop`), y respeta el motivo persistido de
restauración offline. Restore y activación pueden entrar al modo de
recuperación con admisión cerrada. Restore conserva el marcador. La
activación abre la admisión después de comprobar la publicación y confirmar
el recibo de #154, con el rol SQL todavía en `NOLOGIN`. Las
raíces de runtime (y los ejecutables) bajo `/home`, `/root` o `/run/user` se
rechazan con `runtime_root_hidden` antes de instalar nada, porque
`ProtectHome=yes` los oculta. Un `/etc/cron.deny` nuevo se crea `0644` para que
cron lo lea.
`runConsole` toma un bloqueo exclusivo sobre el archivo de resultados y falla
si otra solicitud lo mantiene. Exige un arranque exitoso, un identificador
de invocación de systemd nuevo en el encabezado y un resultado válido.
El arranque comprueba que el escaneo de `/proc` encuentra el PID de runtime
informado por systemd. `certifyStop` repite ese control si systemd aún informa
un PID principal antes de detener las unidades. Exige `/proc` sin `hidepid`,
cgroup del slice vacío, unidades
detenidas y ningún proceso con el UID de runtime, o devuelve
`backup_stop_uncertain` si la lectura es incompleta o se agota el plazo.
Con systemd 255, una unidad que necesitó el
`SIGKILL` final queda `failed` (`Result=timeout`) con el cgroup vacío, y
`ctl` no puede reponerla; se acepta solo con el cgroup vacío. Los entrypoints de
producción de HTTP, worker y consolas no existen todavía: el fixture usa
entrypoints sintéticos.

## Flujo y controles

1. Validar descriptor, directorios privados, revisión exacta de Aureus y parche.
2. Autenticar `release_sha` contra el HEAD real, tipo commit y árbol rastreado
   limpio. Se rechaza código runtime adicional sin rastrear, incluido
   `scripts/observability/**`, dependencia del parser del launcher. Calcular fingerprint
   de los archivos reales; el SHA escrito en JSON no constituye una prueba.
3. Comprobar sintaxis PHP y ejecutar el build real TypeScript/Vite. Copiar los
   assets a una release privada, registrar SHA/fingerprint/hashes de cada archivo.
   El directorio de trabajo debe permanecer limpio durante la construcción.
4. Migrar mediante un proceso de control separado. Su JSON privado contiene
   exactamente `host`, `port` entero, `username`, `password` y `sslmode`; reside
   fuera del repositorio y del runtime. El host/puerto deben coincidir con la
   aplicación, el usuario debe ser distinto y propietario de la base vinculada.
5. Ejecutar migraciones reales users/cache/jobs, columnas MFA upstream e Identity,
   y dependencias canónicas mínimas de User/Partner: permisos, campos personalizados,
   monedas/compañías, títulos/industrias, Partner, followers y columnas de relación.
   Un lock transaccional impide intercalar upgrades. Toda la tanda, historial y
   grants explícitos se confirman juntos o se revierten juntos en PostgreSQL.
6. Construir la caché privada de configuración, iniciar HTTP en la dirección
   `http://127.0.0.1:<puerto>` del descriptor y comprobar la sesión anónima real.
   Se distingue la instancia propia mediante un identificador único de listener.
   Arrancar también un worker de la cola canónica database bajo el mismo rol
   limitado, binding y configuración privada. El ready proviene de su loop real
   después de verificar lectura de jobs; no de un timer ni un PID supuesto.
7. Guardar checkpoint privado de descriptor, fingerprint del entorno y caché.

No hay comandos arbitrarios, flags heredados del operador, `migrate:fresh`,
cuentas administrativas en HTTP ni fallback a una base sin vínculo. La aplicación
continúa usando un rol limitado; las tablas y secuencias reciben solo grants
necesarios, no propiedad ni CREATE/TRUNCATE. El historial de migraciones y el
vínculo no reciben escritura de runtime. La caché lógica es `database` para
compartir rate limiters y locks de MFA; las cachés PHP siguen fuera del checkout.

El perfil excluye exactamente los PanelProvider Admin/Customer upstream mediante
un adapter propio de RegisterProviders. Mantiene Security y los servicios de
dominio. Esto evita cargar sus ajustes/paneles empresariales no instalados; no
simula consola ni modifica Aureus. Una caché que reinserte esos paneles se rechaza.
Un contexto propio de autenticación conecta los hooks de Partner con el mismo
guard `web`. No entra en `Panel::id/make/configure/register/boot`, no registra
paneles, recursos, plugins ni rutas, y no omite observadores o autorización.

La entrega de correo local se habilita únicamente mediante
`APOLLO_LOCAL_SMTP_PORT` en el entorno privado (entero decimal sin ceros iniciales,
1–65535), con origen `http://127.0.0.1:<puerto>` y SMTP fijo `127.0.0.1`.
Publica `apollo.local_delivery` después de validar el vínculo de base. Sin esa
opción, la capability es nula y el mailer sigue en `log`: recuperación/invitación
no simulan una entrega. Con ella, el remitente es `apollo@example.invalid`, no hay
credenciales, relay externo, TLS automático ni fallback. Una caché debe coincidir
exactamente con puerto, capability, remitente y configuración SMTP del archivo
privado; no se acepta un cambio silencioso. Este perfil solo sirve para un sink
local controlado, no para correo productivo.

El listener procesa solo `/api/apollo/v1/`; no entrega archivos estáticos del
repositorio, paneles upstream, `/up` o fixtures. Exige Host exacto, descarta claims
Forwarded y fuerza negociación JSON para evitar redirects a un login HTML. Los
contratos, sesión, CSRF y capacidades siguen en sus providers normales.

```text
node scripts/platform/lifecycle/cli.mjs deploy <descriptor-absoluto> <control-json-privado>
node scripts/platform/lifecycle/cli.mjs rollback <descriptor-absoluto> <checkpoint-privado>
```

El comando deploy registra cancelación antes del arranque y la propaga a ambos
launchers; si se cancela antes de ready, retira los hijos propios y no crea el
checkpoint. Después supervisa HTTP, worker y un observador privado en primer plano.
El observador deriva `deployment.json` del runtime validado, evalúa salud al iniciar
y después de cada pausa de 30 segundos; no solapa consultas. SIGINT/SIGTERM cancela
primero la consulta propia y después detiene ambos hijos. Un fallo de cierre no
se convierte en éxito. Cualquier salida espontánea de HTTP, worker u observador,
incluso con código cero, falla el despliegue, retira los demás y devuelve exit 1.
El worker usa un
entrypoint privado sin argumentos: queue:work database con sleep 1, tries 1,
timeout 30 y quiet; nunca acepta comandos, conexión o flags del descriptor.
No hay reinicio silencioso que oculte una caída; el responsable debe revisar el
diagnóstico privado y arrancar de nuevo. No abre ventanas ni afecta el portal 4173.
Los errores públicos son constantes y no incluyen contraseñas, Dotenv, SQL o stacks.
Incluso un fallo de bootstrap anterior a los middleware se convierte en un cuerpo
finito por el entrypoint; un fallo al terminar no añade otro cuerpo a una respuesta
ya enviada.

La consulta privada de salud también está disponible manualmente, sin una ruta HTTP pública:

```text
node scripts/platform/deployment-artisan.mjs <descriptor-absoluto> "apollo:observe"
node scripts/platform/deployment-artisan.mjs <descriptor-absoluto> "apollo:observe --evaluate"
```

El launcher acepta exactamente esos comandos, valida campos, UUID técnico,
contadores/histogramas acotados y runbook conocido, y devuelve un objeto inmutable.
El wrapper imprime solo ese contrato validado, nunca stdout crudo del framework.
La consulta degradada conserva su reporte finito y devuelve exit 1; la saludable,
exit 0. Los comandos about/cache mantienen su contrato previo silencioso.
El supervisor publica solo estado, correlación técnica y transición de alerta;
no imprime el reporte crudo ni secretos. Si una consulta falla publica degradación
finita; la cancelación normal no publica otra alerta ni deja un ciclo posterior.

## Rollback

Detener el listener propio antes de cambiar configuración. El coordinador debe
restaurar primero el código de la release anterior en un checkout limpio y volver
a instalar sus dependencias verificadas; el rollback **no resetea Git**. Después,
restaurar el checkpoint de esa misma instalación. Se verifican fingerprint real,
identidad, base, clave referenciada y fingerprint del archivo privado. No se acepta
un checkpoint ajeno ni uno anterior a una rotación de clave no reconciliada.

El checkpoint contiene configuración sensible y debe tratarse como un secreto:
ubicación privada no publicada, acceso exclusivo y nunca Git/logs. Restaurarlo no
borra usuarios, pagos ni servicios, no rota claves y no ejecuta down migrations.
Las futuras migraciones deben ser expand/contract y compatibles con la release
anterior antes de una promoción. Si hay una migración irreversible, no promover
sin un procedimiento de recuperación probado y decisión explícita del responsable.
Este incremento prueba rollback de un candidato fallido sobre la misma release
de código y atomicidad DDL; la promoción entre diferentes SHAs requiere conservar
ambos checkouts/dependencias y la evaluación de compatibilidad anterior.

Para promover de preview a staging sobre el mismo runtime, conservar primero
el checkpoint anterior y detener el listener propio. Ejecutar `config:clear`
contra el descriptor vigente **antes** de cambiar `environment` en el descriptor:

```text
node scripts/platform/deployment-artisan.mjs <descriptor-absoluto> "config:clear"
```

Después guardar el descriptor staging y ejecutar deploy con el provisionador
privado válido. No se relaja la comparación estricta descriptor/caché: arrancar
staging con una caché preview sigue siendo un rechazo legítimo, no una prueba de
fallo del provisionador. Si deploy falla después de `config:cache`, la caché
puede pertenecer ya al candidato. La recuperación es explícita con el checkpoint
anterior; deploy no promete rollback automático. Liberar únicamente el listener
o socket propio que impidió el arranque antes de verificar la recuperación HTTP.

## Evidencia

```text
node --test tests/platform/lifecycle/*.test.mjs
node scripts/verify-deployment-lifecycle.mjs
```

El runner completo exige código comprometido limpio; no tiene bypass para source
en desarrollo. Crea sus propios clústeres PostgreSQL 16, puertos aleatorios y
directorios temporales externos, sin `.env.testing` compartido. Comprueba build,
migraciones reales, sesión persistida, rutas privadas bloqueadas, rechazo de
origen ajeno, caché sin paneles, rechazo de contraseña del provisionador con
descriptor/caché compatibles, fallo de listener **posterior** a `config:cache`
por un puerto ocupado por un socket propio, rollback de descriptor/caché con
snapshot íntegro de usuarios conservado, despliegue staging positivo y retorno
explícito a preview,
fallo DDL con tabla preexistente intacta y retirada de procesos/containers propios.
También crea User/Partner reales sin desactivar eventos, invita con auditoría e
idempotencia, entrega la cola cifrada mediante el worker propio del despliegue al SMTP sink y
restablece la contraseña por HTTP: token de un solo uso, MFA/membresía conservados
y aviso de cambio, sin invocar queue:work desde fixtures. Comprueba además caída
espontánea HTTP/worker y teardown del hermano. El probe sintético adicional comprueba perfiles frescos y
cacheados y rechazo de puertos inválidos o diferentes al puerto cacheado; no
certifica por sí solo autenticidad de release.
Los tests puros prueban SHA falso/source sucio/source runtime sin rastrear,
dependencias de observabilidad rastreadas como control positivo y archivos
de observabilidad sin rastrear tanto en la raíz del directorio como anidados,
destinos/flags no autorizados y ausencia de overrides de fixtures.

Los permisos de OS/mounts y backup/restore completo pertenecen a APOLLO-021. El
flujo de validación local debe invocar este runner como control obligatorio; la revisión
de su evidencia y el cierre de #13 corresponden al coordinador. No se declara M1
completo por este incremento.

El workflow histórico disponía de 30 minutos para los tres builds locales y el
ejercicio real de migración/rollback. Desde ADR-0023 estos controles se ejecutan
localmente antes del push y conservan sus límites propios y evidencia.

Una terminación forzosa del host (SIGKILL o TerminateProcess en Windows) no puede
ejecutar cleanup en Node; no se promete supervivencia ni recuperación automática
ante ese caso. La supervisión del host/servicio sigue siendo un criterio aparte.

El mismo supervisor inicia y retira el [mantenimiento periódico MFA](identity-maintenance.md).
Los fallos de pasada se reportan sin datos privados y se reintentan en el siguiente
intervalo, conservando el ciclo de degradación/recuperación del entorno. Si no se
puede acreditar la retirada de su proceso, se retira el despliegue y se devuelve
un error finito.
