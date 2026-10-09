# Vínculo operador/base — incremento APOLLO-021

El arranque dedicado comprueba el vínculo persistente en la **conexión real de
Laravel**, antes de que los proveedores consulten tablas de negocio. Un
descriptor válido no basta: la base debe tener exactamente el operador, UUID de
instalación y nombre de base esperados. Ausencia o discrepancia detiene el
arranque con un mensaje constante, sin revelar conexión o credenciales.

Esto no completa APOLLO-021 ni M1. No activa HTTP, workers, operadores reales,
reservas ni infraestructura cloud.

## Aprovisionamiento explícito

El plano de control utiliza `modules/Apollo/Platform/database/installation-binding.sql`
con PostgreSQL 16/psql, una identidad administrativa separada y una base dedicada
previamente creada. El rol de aplicación debe existir, no ser propietario de la
base y no tener privilegios administrativos ni pertenecer a otros roles.

```text
psql --no-psqlrc --set=ON_ERROR_STOP=1 --single-transaction
  --dbname=<base-dedicada> --username=<identidad-de-aprovisionamiento>
  --set=database_name=<base-dedicada> --set=operator_id=<operador>
  --set=installation_id=<uuid> --set=runtime_role=<rol-aplicacion>
  --file=modules/Apollo/Platform/database/installation-binding.sql
```

El ejemplo enumera argumentos; no es una orden para aplicar a bases existentes.
Las contraseñas no van en argumentos, descriptor ni Git: usar un archivo pgpass
privado o el entorno protegido del plano de control. Revisar destino y permisos
antes de ejecutar; revocar CONNECT público afecta a quienes dependan de él.
Antes de crear objetos, el script psql rechaza un CONNECT explícito de cualquier
rol distinto del propietario confiable y del runtime previsto. No revoca ese
grant ajeno: el administrador debe revisarlo y corregirlo explícitamente. El
fallo revierte toda la transacción y conserva los permisos anteriores.
Rechaza también que el runtime previsto ya tenga CONNECT efectivo sobre otra
base conectable, ya sea directo, heredado o público.

El SQL crea el esquema privado `apollo_platform` y una sola fila de vínculo.
La fila no se puede cambiar, eliminar ni truncar mediante DML normal; la clave
singleton impide una segunda fila. Se revocan CONNECT/TEMPORARY públicos y CREATE
en `public`. La aplicación recibe CONNECT, USAGE y SELECT del vínculo, nunca sus
permisos de escritura ni el secreto administrativo. Los permisos sobre tablas de
negocio se conceden por separado, no con GRANT ALL ni como propietario.

Se exige una transacción con errores bloqueantes: un intento duplicado o con
metadata incorrecta falla y no sobrescribe el vínculo. El arranque no crea,
corrige ni adopta una base automáticamente. Las migraciones futuras deben usar
un camino controlado separado, no habilitar el rol administrativo en el runtime.

## Comprobación del runtime

`RuntimeBootstrap` registra el servicio de base de Laravel y entrega su PDO a
`DatabaseBinding`. No abre una conexión de prueba distinta. Rechaza superusuario,
CREATE DATABASE/ROLE, REPLICATION, BYPASSRLS, membresías en cualquier otro rol,
CREATE en la base/esquemas y escritura total o por columna sobre el vínculo.
Rechaza también miembros que hereden el rol de aplicación y el permiso directo
TEMPORARY sobre su base. Requiere una tabla ordinaria que no pertenezca a la
aplicación. Detectar permisos indebidos no los revoca automáticamente: el plano
de control debe corregirlos antes de permitir el arranque.
También rechaza CONNECT público o concedido a otro rol no propietario en la ACL
de la base, incluso si apareció después del aprovisionamiento. No basta revisar
las membresías del runtime para detectar este acceso directo.
El runtime tampoco puede conservar GRANT OPTION sobre CONNECT, que le permitiría
conceder acceso a otro rol; la corrección de privilegios pertenece al plano de
control confiable, no a la aplicación.
Su rol efectivo no debe tener CONNECT sobre ninguna otra base conectable del
clúster, incluidas las bases de mantenimiento. Hay que revisar y cerrar los
grants públicos o directos existentes desde el plano de control antes de
aprovisionar. No se ejecuta una revocación global automática: afectaría a otras
aplicaciones que compartan el clúster. Si no puede garantizarse esa exclusividad,
debe utilizarse un clúster dedicado en lugar de aceptar un arranque inseguro.

Solo se conserva la conexión `pgsql`, con los campos exactos del perfil
certificado: sin réplicas read/write, connect_via_database, PDO options ni rutas
de conexión alternativas. La configuración cacheada recibe las mismas
comprobaciones y la base se verifica de nuevo en cada arranque. Los modos TLS
nativos siguen admitidos, sin certificar sus certificados o transporte.

## Pruebas y límites

```text
node scripts/verify-runtime-bootstrap.mjs
node scripts/verify-database-binding.mjs
node scripts/verify-core.mjs quality
node scripts/verify-core.mjs integrity
```

Ambos runners crean su propio clúster PostgreSQL 16 desechable con puerto aleatorio
solo en loopback. A/B tienen bases, roles, contraseñas y claves separados; ningún
secreto administrativo entra al proceso PHP. Se comprueban lecturas/escrituras
locales positivas, rechazo de CONNECT cruzado, alteración/DML/DDL del vínculo,
metadata ajena/ausente, privilegios peligrosos y conexiones cacheadas alternativas.
El control de herencia demuestra primero que B puede leer el vínculo de A con
ese grant indebido, exige rechazo del arranque de A y verifica la denegación de
CONNECT después de revocarlo. El control TEMPORARY crea una tabla temporal como
positivo, exige rechazo del arranque y comprueba que la creación se niega tras
revocar el permiso. Ambos controles fallan si se elimina su protección.
El caso de base preexistente concede CONNECT a B, demuestra su conexión, exige
fallo del aprovisionamiento sin crear esquema ni eliminar el grant, y completa
el aprovisionamiento solo después de revocarlo explícitamente. Otro control
concede CONNECT a B o PUBLIC después de vincular A: el arranque cacheado de A
debe detenerse y volver a funcionar únicamente tras corregir la ACL.
La regresión inversa concede al rol de A acceso y lectura del vínculo en B,
demuestra la lectura ajena y exige rechazo del arranque de A; tras revocar los
grants, A funciona y no puede conectar B. También se comprueba CONNECT público
de una base de mantenimiento y aprovisionamiento con un rol contaminado por
acceso a otra base. Los defaults públicos se cierran solo en los clústeres
sintéticos propios, nunca automáticamente en un clúster existente.
Se verifica rollback del aprovisionamiento fallido y persistencia de ambos
vínculos. Los recursos propios se retiran incluso al fallar; no se usan bases
externas ni se altera el núcleo fijado. CI ejecuta ambas integraciones en Linux.

El administrador PostgreSQL/host y el código de aprovisionamiento son confiables:
un superusuario puede alterar esquema, triggers, grants o datos. Este mecanismo
no pretende impedirlo ni ocultar nombres públicos del catálogo. Un rol limitado
puede operar tablas de su propia base según sus grants; estos tests no certifican
todavía todos los grants de Aureus ni una migración completa. La detección de
datos mixtos requiere contratos con Identity, no leer sus tablas desde Platform.

Siguen pendientes la suite completa HTTP de lectura/inferencia/escritura y replay
de cookies/tokens entre operadores, workers/colas, aislamiento OS/ACL/mounts,
backup/restore auténtico, lifecycle y revisión final de seguridad. Los seis
issues de M1 conservan su aceptación completa y permanecen abiertos.
