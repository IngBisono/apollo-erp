# Rescate local del propietario: avance y límites

Procedimiento aprobado en [ADR-0021](../decisions/0021-personally-verified-mfa-recovery.md).
Este documento describe el incremento de M1 integrado mediante PR #132. El flujo
completo se prueba con cuentas sintéticas y su revisión y CI pasaron antes de la
fusión. No autoriza ejecutar pruebas contra cuentas reales ni sustituye la
aceptación conjunta humana de #9.

El dominio y persistencia están integrados mediante PR #120, después de cuatro
controles CI y revisión. El ancla opcional quedó integrada mediante PR #121.
La [autoridad OS de lectura](local-owner-policy.md) quedó integrada mediante PR #123. El ejecutor
compone esa autoridad con el registro PostgreSQL real, entrega privada y la
inscripción MFA HTTP existente. Windows tiene prueba local del flujo completo;
Linux tiene pruebas locales de policy, entrega y supervisión. La composición
Linux completa está integrada en el CI hospedado (job `core`: `verify-local-owner-policy`,
`verify-owner-delivery` y `verify-owner-recovery-executor`).
El CI conserva la prueba nativa Windows; la composición con PostgreSQL se ejecuta
en Ubuntu después de adquirir la imagen con los reintentos existentes. GitHub
[requiere un runner Linux para los contenedores de servicios](https://docs.github.com/en/actions/tutorials/use-containerized-services/use-docker-service-containers).

El adaptador local `LocalOwnerMfaRecoveryAuthority` conecta el puerto Identity
con el contrato público `LocalOwnerPolicyAuthority` de Platform. No lee tablas
internas ni admite un principal aportado por la solicitud. Cada llamada obtiene
una lectura verificada nueva; no conserva el actor entre llamadas. Convierte
fallos de autoridad o metadata inválida en una denegación fija sin encadenar el
diagnóstico privado. No está registrado en el contenedor HTTP ni activa rescate.

Su prueba unitaria verifica mapeo, revalidación y denegación con un doble explícito;
no prueba propietario OS, conexión PostgreSQL o entrega privada. Las pruebas
de composición y runtime descritas al final sí recorren esas fronteras reales.

## Reglas implementadas y verificadas en el dominio

- La autoridad local se obtiene de un puerto confiable y se revalida dentro de
  la transacción. Un DTO, variable de entorno o confirmación del usuario no
  acredita por sí solo la identidad del propietario del equipo.
- El beneficiario debe ser una cuenta activa, exclusiva del operador, y el único
  usuario Administrador general global vigente con paquete autorizado. Se cuentan
  usuarios, no membresías. Otro administrador sin MFA o pendiente de recuperación
  sigue contando; no convierte esta excepción en una recuperación masiva.
- Cualquier historia de membresías en otro operador, incluso inactiva, impide
  una nueva autorización. Se exige constancia personal y revisión esperada.
- Se reutilizan el estado y la autorización canónicos: diez minutos de vigencia,
  token aleatorio almacenado solo como hash, revisión incrementada y nuevo MFA
  obligatorio. Contraseña y permisos no se modifican.
- La intención queda ligada a operador, instalación, principal del sistema
  operativo y referencia del propietario. La comparación de esos cuatro campos
  es estricta; referencias como `1` y `01` no son equivalentes.
- Reconciliar una intención ya confirmada devuelve solo su metadata original,
  nunca el token ni una segunda revocación. Otra intención o clase de actor
  produce conflicto. Renovar exige una autorización nueva y explícita.

`VerifiedInstallation`, publicado por Platform después de comprobar la conexión
y el binding dedicado reales, contiene únicamente operador e instalación.
No contiene credenciales y no sustituye la acreditación del propietario por OS.
Identity consume el contrato público, sin leer las tablas internas de Platform.

El incremento local de [registro del propietario](owner-policy-registry.md)
añade un ancla opcional inmutable control-plane y `OwnerPolicyRegistry` con
revalidación PDO dinámica. Vincula principal y bytes de policy a la instalación;
no permite que el servicio se registre a sí mismo. Por sí solo no autentica el OS;
el ejecutor añade la comprobación nativa. El ERP normal no exige ese registro para arrancar.

## Verificación disponible

Desde la raíz del repositorio:

```text
php tests/identity/owner-mfa-recovery-domain.php
php tests/identity/owner-mfa-recovery-authority.php
node scripts/verify-identity.mjs unit
node scripts/verify-identity.mjs quality
node scripts/verify-identity.mjs integration
node scripts/verify-session-auth.mjs integration mfa-administration
node scripts/verify-session-auth.mjs integration mfa-recovery
node scripts/verify-runtime-bootstrap.mjs
```

La prueba nativa también forma parte de `unit.php`. Sus dobles prueban reglas y
rollback en memoria; no demuestran locks PostgreSQL, ACL, principal OS real ni
entrega segura. La prueba de bootstrap sí comprueba el contrato mínimo sobre
runtime dedicado normal/cacheado y mantiene los controles negativos existentes.

## Persistencia y revocación verificadas localmente

`PostgresOwnerMfaRecoveryStore` usa la misma conexión, estado y grant canónicos.
Toma primero el lock del operador, resuelve todos sus usuarios candidatos y los
bloquea en orden antes de comprobar la elegibilidad. No crea un usuario duplicado
ni una cuenta administrativa ficticia para representar al propietario.

La migración conserva por defecto el actor HTTP histórico y añade un actor local
con principal OS, referencia e instalación. Las dos formas son excluyentes y se
comprueban también mediante restricciones SQL; un recibo de una forma no se
reinterpreta como la otra. El rollback de esta migración se rechaza si eliminaría
constancias del propietario. No borra ni transforma ese historial automáticamente.

La revocación compartida conserva los modelos, cifrado y sesiones canónicos;
la autorización HTTP sigue exigiendo el MFA real de su administrador. La cuenta
no recibe permisos nuevos ni pierde su contraseña. El rol runtime no recibe DDL.

La reejecución independiente local verificó PostgreSQL normal/cacheado, upgrade
con historial HTTP existente, restricciones SQL, elegibilidad, rollback de estado
y auditoría con factores/sesiones presentes y dos procesos realmente esperando
el lock: reconciliación sin secreto y rechazo de una intención con revisión vieja.
Solo se confirma un grant y una revisión por intención. Las regresiones HTTP de
autorización e inscripción, el dominio y el análisis estático también pasaron.
La autoridad del propietario en esas pruebas de persistencia es un doble explícito:
la evidencia de base de datos no acredita al propietario por el sistema operativo.

## Entrega privada y ejecutor

### Entrega privada verificada como componente

`OwnerRecoveryDelivery` transporta temporalmente el resultado canónico. No guarda
un segundo grant en una tabla ni modifica factores, permisos, revisiones o
sesiones por su cuenta. Exige una autoridad OS vigente antes de actuar y la vuelve
a comprobar durante el acceso. El replay sin token no recrea el archivo.

Ambas plataformas escriben y vacían un `.pending` privado antes de publicar
atómicamente el `.grant` sin reemplazo. En Windows la
[entrega nativa](owner-windows-transport.md) reclama el recibo por identidad
y huella después de validar datos y autoridad. Linux verifica el modo `0700`
del directorio, modo `0600`, UID, identidad de descriptores y lock exclusivo.
Si el escritor se detiene después de enlazar el grant, al abrirlo se retira
el alias temporal verificado. El UID propietario y root siguen siendo confiables.
La limpieza retira temporales privados huérfanos tras diez minutos y conserva
recibos inválidos, incluidos los que tienen un ID distinto al de su nombre.
El bloqueo MFA permanece cuando caduca un recibo.

```text
node scripts/verify-owner-delivery.mjs host
node scripts/verify-owner-delivery.mjs linux
node scripts/verify-owner-delivery.mjs quality
```

`host` exige Windows real y PHP/core preparados. `linux` ejecuta PHP directamente
en Linux con UID no root; desde Windows usa un contenedor sin red/capacidades,
fuentes de solo lectura y `/tmp` efímero, con UID 10001. Requiere la imagen ya
adquirida `php@sha256:60a100afa8efd88c0f556ce60e891c9bb8b1e8bca15721e4db07eca4fa79c07a`
(PHP 8.3.36); no instala herramientas ni cambia el equipo. Solo retira un
contenedor con el nombre aleatorio y la etiqueta de esta ejecución.

Las pruebas usan un registro doble explícito, archivos y valores sintéticos.
Comprueban publicación/consumo, duplicados, replay, expiración y conservación de
archivos vecinos. Linux añade negativos de UID, permisos, enlaces, FIFO, lock y
datos inválidos. No son evidencia de un rescate canónico con PostgreSQL o HTTP.

### Composición y operación

El ejecutor separado ya contiene validación del consentimiento personal y del
formato de la intención, comprobación de la revisión Git y supervisión del proceso.
Su salida está limitada a metadatos ligados al mismo usuario, operación y revisión
solicitados. No acepta una respuesta de limpieza como confirmación de recuperación.
PHP devuelve estados redactados para el rechazo sin commit, la autorización
incierta y el fallo de limpieza. La CLI los traduce a los códigos 3, 2 y 4,
respectivamente. Si se pierde la respuesta de `authorize` tras el despacho,
el resultado también es incierto y se reconcilia la misma intención.

```text
node scripts/verify-owner-recovery-executor.mjs unit
node scripts/verify-owner-recovery-executor.mjs quality
node scripts/verify-owner-recovery-executor.mjs integration
node scripts/verify-owner-recovery-executor.mjs runtime
```

La supervisión tiene pruebas reales Windows/Linux, incluidas cancelación y muerte
del llamador. Linux mantiene un líder de grupo hasta el retiro de sus descendientes;
el código instalado es confiable y no debe escaparse voluntariamente de ese grupo
mediante `setsid`. No es un sandbox de código ajeno. El contenedor de prueba usa la
imagen fijada `node@sha256:3ed98443660ff48413b5af19ecefce3b9d50845a901a43420d47cc63a9fddbe9`
(Node 22.23.3), sin red, sin capacidades y con UID 10001. La revisión de arranque
corrigió la construcción del comando para que ocurra después de cargar las clases.
`integration` recorre el ejecutor comprometido en Git y las autoridades OS/PDO
reales. Rechaza ausencia de registro, revisión incorrecta, administrador de
sucursal, otro administrador activo e historial de membresías ajenas, sin cambiar
el estado canónico. El control positivo conserva contraseña/permisos, revoca
factores/sesiones, rota remember_token y verifica procedencia/hash del grant.

`runtime` inicia el servidor HTTP local con el descriptor dedicado. Fuerza un
fallo de entrega después del commit: la revisión, constancia y bloqueo permanecen;
limpiar un archivo inválido se rechaza y el replay no regenera el secreto. Expirar
y limpiar la entrega tampoco libera MFA. La renovación personal explícita crea
otra revisión. Un consumidor PHP privado toma el grant y realiza la inscripción
HTTP sin imprimirlo: prueba rechazo de contraseña sola, consumo único del grant,
TOTP incorrecto/correcto, almacenamiento canónico cifrado/hasheado, acceso y códigos
nuevos de un uso. Los códigos anteriores fallan. No se cambian contraseña/permisos.

El [procedimiento operativo](owner-mfa-recovery-runbook.md) explica entrega,
reconciliación, caducidad y la responsabilidad humana. No hay allowlist ampliada
ni emisión de secretos por consola, argumentos, entorno o correo. No se promete
borrado físico seguro. La revisión final y el CI protegido (`ci-required`) se
completaron antes de integrar la PR #132.

La prueba OS será sobre directorios sintéticos propios. Si PHP y el propietario
se ejecutan con el mismo SID/UID, comparten la autoridad de ese principal: una ACL
no los separa por nombre de proceso. Una separación productiva exige identidades
OS distintas y su propia verificación; este incremento no afirma que ya exista.

Las demás condiciones técnicas de Identity (soporte temporal, matriz de
autorización y recuperación MFA) están integradas; permanecen pendientes la
aceptación conjunta humana de #9 y las otras áreas de M1. No debe considerarse
terminado el milestone por este procedimiento ni por estas pruebas.
