# Autoridad local de lectura de policy

Incremento de M1, ligado al [registro del propietario](owner-policy-registry.md).
No habilita rescate de cuentas, ejecutor, entrega de autorizaciones ni recuperación
por correo. Una lectura verificada no conserva un bloqueo OS para otra operación.

## Contrato

`LocalOwnerPolicyAuthority.current()` publica `VerifiedLocalOwnerPolicy` después
de comprobar principal efectivo, jerarquía privada y bytes reales del archivo.
Incluye registro, archivo canónico y directorio de entrega, sin credenciales.
Identity deberá consumir este contrato, nunca tablas internas de Platform.

La policy se llama `owner-policy.json`, está fuera del checkout y tiene entre uno
y 16384 bytes UTF-8. Su objeto contiene exactamente `schema_version` (1),
`operator_id`, `installation_id`, `principal_id` y `owner_reference`, ligados al
registro control-plane. El SHA-256 cubre los bytes originales, no una
reserialización JSON. El registro se relee antes y después; no se cachea autoridad.
`delivery` es un directorio hermano privado obligatorio. El futuro ejecutor debe
revalidar autoridad y proteger escritura/consumo: este contexto no entrega tokens.

## Windows

Solo CLI: Windows PowerShell de la instalación estándar `C:\Windows`, fuente fija,
sin perfiles ni cambio de ExecutionPolicy. La identidad efectiva se compara antes
de cargar C#. No se autoriza por `USERNAME`, `USER`, `PATH` o `PSModulePath`.
La compilación usa un scratch privado creado con DACL protegida debajo del
directorio de código instalado confiable, con temporales explícitos y variables
TMP/TEMP solo del proceso. Una instalación read-only falla sin fallback. Se limpia
antes de publicar respuesta; una entrada inesperada conserva la carpeta privada
y deniega la respuesta, sin borrado recursivo ni cambios de ACL ajenos.

El auxiliar conserva handles no-follow, rechaza reparse points/rutas ambiguas,
comprueba identidad y seguridad por handle y no comparte borrado. La policy
tampoco comparte escritura y exige un solo enlace. Root, policy y delivery
exigen propietario y DACL protegida exclusivos del SID registrado; los ancestros
no pueden permitir reemplazo por otros principales. Administradores, SYSTEM y
TrustedInstaller pertenecen a la frontera privilegiada del host.

El protocolo STDIN/STDOUT usa base64 canónico acotado, nunca tokens. Los errores
nativos terminan con código 64 sin contenido ni diagnósticos; PHP publica un error
genérico. Su límite de lectura no es un deadline duro de proceso Windows: antes
de habilitar el ejecutor se necesita supervisión externa de su árbol de procesos.
No existe una ruta HTTP hacia este lector.

## Linux

`posix_geteuid()` acredita el principal, no una variable de entorno. Root y
delivery propios requieren modo 0700; policy propia, modo 0600 y un solo enlace.
Se rechazan symlinks, componentes ambiguos y ancestros modificables por otros,
excepto un ancestro sticky de root. Se conservan descriptores y se revalidan
device, inode, permisos, propietario y bytes de policy.
Para directorios se comparan identidad, tipo, permisos y propietario/grupo; no se
rechaza una lectura porque un hermano ajeno cambie tamaño, fechas o número de
enlaces del ancestro compartido. La policy conserva además todas las comprobaciones
de tamaño, fechas y enlace único. El cambio no permite sustituir rutas ni abrir permisos.

Cada ancestro de la ruta de la policy debe ser legible por el propietario además de
recorrible: la verificación abre cada directorio para conservar su descriptor. Un
ancestro solo de búsqueda (por ejemplo `0711` de root) se rechaza aunque permita
llegar a la policy. Al aprovisionar, usar ancestros con lectura para el propietario
(por ejemplo `0755` de root o directorios propios `0700`).

PHP no ofrece aquí `openat`/`O_NOFOLLOW`: la verificación por descriptor y jerarquía
protegida no promete resistir a root ni a procesos del mismo UID. Un filesystem
sin estas garantías no está admitido.

## Verificación y límites

```text
node --test tests/platform/owner-policy-windows.test.mjs
node scripts/verify-local-owner-policy.mjs unit
node scripts/verify-local-owner-policy.mjs host
node scripts/verify-core.mjs quality
```

Las fixtures Windows son directorios sintéticos aleatorios bajo el perfil, con
marcador y ACL propias. No alteran permisos de AppData, del perfil o de cuentas.
Su limpieza valida el target exacto y desenlaza junctions/hardlinks sin borrar
destinos. Linux utiliza temporales propios. La prueba host usa un registro doble
explícito; binding/permisos PostgreSQL se prueban por separado en la suite del
registro. La composición con el ejecutor quedó integrada mediante PR #132 (`owner-mfa-recovery.md`).

Controles negativos: principal ajeno, digest/scope/registro alterados, cambio de
registro entre lecturas, ACL/modos abiertos, hardlinks, rutas ambiguas, policy
inválida y delivery ausente. Windows añade junctions/protocolo y Linux, symlinks.
CI ejecuta la verificación de cada familia en su host real.
El job Windows provisiona PHP y el core fijado antes de ejecutar los modos
`unit` y `host`: cubre también el adaptador PHP→PowerShell, no solo el auxiliar
nativo. Su resultado sigue siendo dependencia obligatoria de `planning-baseline`;
un fallo de instalación o del adaptador no puede convertirse en un check omitido
aceptado. La prueba Ubuntu del mismo contrato y del lector Linux se conserva.
La prueba Linux de carrera modifica un hermano propio entre snapshots reales del
descriptor; conserva controles negativos de cambio de permisos de archivo/directorio,
contenido, fecha, hardlink y sustitución del archivo. No altera `/tmp` directamente
ni simula sus metadatos. El wrapper de funciones existe solo en esa prueba.

Código instalado, toolchain y host son confiables. Mismo SID/UID significa misma
autoridad: no se separan procesos por nombre. La separación productiva entre el
propietario y el usuario del servicio debe provisionarse/verificarse aparte.
