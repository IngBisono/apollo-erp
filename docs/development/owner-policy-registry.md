# Registro del propietario de instalación

Incremento interno de [ADR-0021](../decisions/0021-personally-verified-mfa-recovery.md)
para evitar que un usuario del servicio se declare propietario mediante su propio
archivo. **No habilita por sí solo el rescate local**: la identidad OS, ACL/policy
(PR #122/#123), el ejecutor separado y la entrega privada (PR #132) se integraron
en incrementos posteriores; véase [rescate del propietario](owner-mfa-recovery.md).
No se han registrado propietarios ni modificado permisos de instalaciones reales.

## Frontera de confianza

`VerifiedInstallation` acredita el contexto dedicado, no la propiedad del host.
Una policy privada con SID/UID elegidos por el llamante tampoco basta: demuestra
control de ese archivo, no autorización para recuperar el administrador.

Platform publica `OwnerPolicyRegistry` explícitamente después de comprobar el PDO
dedicado de Laravel. `current()` vuelve a validar esa misma conexión y el binding;
exige tabla ordinaria protegida, propietario distinto del runtime, lectura de tabla
y ausencia de permisos de escritura de tabla **y columnas**. Después comprueba un
solo registro, operador/instalación coincidentes, metadata válida y fecha finita.
No conserva una copia de la identidad entre llamadas como sustituto del control.

Devuelve `RegisteredOwnerPolicy`: operador, instalación, principal, referencia del
propietario, SHA-256 y UUID de registro. Ese DTO tampoco autentica un proceso OS.
El futuro adapter de Identity consumirá el contrato, sin consultar tablas internas
de Platform. No hay endpoint HTTP, comando ordinario ni permiso ERP nuevo.

El arranque normal, HTTP y cola **no consultan ni crean** el registro opcional.
Si falta o es inválido, `current()` deniega el rescate con un error constante, sin
devolver SQL, credenciales o metadata parcial. El ERP puede seguir arrancando.

## Provisión separada

`modules/Apollo/Platform/database/installation-owner.sql` es provisión explícita
de control-plane, **no** una migración de aplicación. Requiere `psql --no-psqlrc`,
`ON_ERROR_STOP=1` y transacción única, sobre un binding dedicado ya existente.
Solo puede provisionar la identidad confiable que posee su esquema y tabla,
distinta del runtime. Su ejecución real en una instalación queda sujeta a la aceptación
conjunta de #9 y a la provisión de la policy/autoridad OS; las pruebas utilizan exclusivamente clústeres propios.

Variables requeridas:

- Contexto existente: `database_name`, `operator_id`, `installation_id`, `runtime_role`.
- Policy: `principal_id` canónico `unix:<UID>` o `windows:<SID>`, `owner_reference`
  interna sin datos personales y `policy_sha256` hexadecimal minúsculo.
- Constancia de registro: `registration_id` UUID y `registration_reference`
  interna. Las dos referencias admiten hasta 200 bytes UTF-8, sin controles ni
  espacios al principio/final.

El SHA-256 corresponde a **los bytes UTF-8 exactos** del archivo, sin normalizar
JSON, saltos de línea o espacios. No debe reescribirse después de registrar el
digest. No contiene tokens ni contraseñas. La validación segura del propio archivo
y su jerarquía todavía no está implementada.

El registro es singleton; conserva fecha del servidor y constancia. Repetir con
idéntica intención no cambia fila, fecha ni ACL. Un valor distinto se rechaza:
no hay rotación automática de propietario/policy en el MVP. El trigger existente
impide UPDATE/DELETE/TRUNCATE, incluso accidentales desde control-plane. Runtime
recibe solo SELECT; no puede insertar, cambiar propietario, quitar trigger o tabla.

El control-plane y el código instalado siguen siendo confiables: un superusuario
PostgreSQL puede desactivar controles. Esto no promete resistir a ese actor ni
separar procesos que compartan SID/UID. Producción requerirá principal de servicio
distinto y comprobaciones reales de OS. No se ha realizado esa provisión aquí.

## Verificación

```text
node scripts/verify-owner-policy-registry.mjs
node scripts/verify-runtime-bootstrap.mjs
node scripts/verify-database-binding.mjs
node scripts/verify-core.mjs quality
```

El runner usa PostgreSQL 16 desechable, puerto aleatorio loopback y credenciales
sintéticas. Comprueba registro idéntico, operador/instalación ajenos, autoafirmación
del runtime, inmutabilidad, grants de tabla/columnas/PUBLIC, pérdida de SELECT,
propietario de tabla runtime y sustitución por vista. Un proceso PHP conserva el
**mismo PDO y objeto** mientras otro proceso altera permisos o instalación; la
segunda lectura debe denegarse, con control positivo antes/después.

Las credenciales pasan al probe por stdin, no por argumentos o salida; errores
son constantes y el contenedor propio se retira. La suite de bootstrap comprueba
además la publicación explícita normal/cacheada sin registro. CI ejecuta ambos.
Esta evidencia de PostgreSQL no prueba autoridad OS, entrega de token o M1 completo.
