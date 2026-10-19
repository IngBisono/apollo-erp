# Rescate local del propietario: avance y límites

Procedimiento aprobado en [ADR-0021](../decisions/0021-personally-verified-mfa-recovery.md).
Este documento describe un incremento de M1 todavía en desarrollo. No habilita
cuentas reales ni certifica el rescate completo.

El dominio y persistencia están integrados mediante PR #120, después de cuatro
controles CI y revisión. El ancla opcional quedó integrada mediante PR #121.
La [autoridad OS de lectura](local-owner-policy.md) está en verificación separada;
ninguno de estos incrementos habilita aún ejecutor o entrega privada.

El adaptador local `LocalOwnerMfaRecoveryAuthority` conecta el puerto Identity
con el contrato público `LocalOwnerPolicyAuthority` de Platform. No lee tablas
internas ni admite un principal aportado por la solicitud. Cada llamada obtiene
una lectura verificada nueva; no conserva el actor entre llamadas. Convierte
fallos de autoridad o metadata inválida en una denegación fija sin encadenar el
diagnóstico privado. No está registrado en el contenedor HTTP ni activa rescate.

Su prueba unitaria verifica mapeo, revalidación y denegación con un doble explícito;
no prueba propietario OS, conexión PostgreSQL o entrega privada. Esa composición
real y el ejecutor siguen siendo trabajo necesario antes de aceptar el rescate.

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
Identity consumirá ese contrato, sin leer las tablas internas de Platform.

El incremento local de [registro del propietario](owner-policy-registry.md)
añade un ancla opcional inmutable control-plane y `OwnerPolicyRegistry` con
revalidación PDO dinámica. Vincula principal y bytes de policy a la instalación;
no permite que el servicio se registre a sí mismo. No autentica todavía el OS ni
habilita el ejecutor; el ERP normal no exige ese registro para arrancar.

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
La autoridad del propietario en estas pruebas sigue siendo un doble explícito:
la evidencia de base de datos no acredita al propietario por el sistema operativo.

## Trabajo todavía necesario

Aceptación e integración de la autoridad OS/policy privada, ejecutor separado y
entrega temporal exclusiva del token. El lector OS ya tiene pruebas locales de
contrato/host Windows y revisión independiente, pero la comprobación Linux en CI
y composición con el rescate siguen pendientes. El ejecutor no debe ampliar las allowlists
de comandos ordinarios ni enviar tokens por salida, argumentos, entorno o correo.

Un fallo de entrega posterior al commit debe conservar el resultado incierto y
el bloqueo pendiente. El replay no recuperará el secreto; hará falta reconciliar
la operación y renovar explícitamente. Deben probarse limpieza y residuos tras
interrupciones, sin prometer borrado físico seguro.

La prueba OS será sobre directorios sintéticos propios. Si PHP y el propietario
se ejecutan con el mismo SID/UID, comparten la autoridad de ese principal: una ACL
no los separa por nombre de proceso. Una separación productiva exige identidades
OS distintas y su propia verificación; este incremento no afirma que ya exista.

Siguen pendientes las otras condiciones originales de Identity y M1. No debe
considerarse terminado el milestone por la aprobación de este procedimiento o
por pasar únicamente estas pruebas de dominio.
