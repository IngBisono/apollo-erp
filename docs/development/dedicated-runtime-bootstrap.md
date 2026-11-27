# Arranque dedicado — incremento APOLLO-021/APOLLO-024

Este incremento conecta el [descriptor aprobado](deployment-descriptor.md) con el
arranque real de Laravel mediante un lanzador CLI administrado. No completa M1,
no crea instalaciones de negocio ni activa HTTP, workers o producción.

## Contrato y uso

`scripts/platform/runtime-launcher.mjs` exporta `prepareDeployment` y
`runDeploymentCommand`. El primero valida el descriptor/layout sin leer secretos;
el segundo comprueba la composición exacta del núcleo y ejecuta solo:

```text
node scripts/platform/deployment-artisan.mjs <ruta-absoluta-a-deployment.json> apollo:about
node scripts/platform/deployment-artisan.mjs <ruta-absoluta-a-deployment.json> config:cache
node scripts/platform/deployment-artisan.mjs <ruta-absoluta-a-deployment.json> config:clear
```

No admite opciones adicionales, migraciones, comandos arbitrarios ni producción.
Se descartan variables heredadas de aplicación, conexión y PHP/Node; solo se
conserva una lista explícita de variables de OS/toolchain. Operador, origen,
nombre de base, cookie, almacenamiento y las cinco rutas de caché provienen del
descriptor. Debug y bootstrap de administrador quedan desactivados.

El proceso PHP carga únicamente `environment/.env.apollo` en la raíz privada:

- Obligatorios: `APP_KEY` (base64 de 32 bytes), `DB_HOST`, `DB_PORT`,
  `DB_USERNAME`, `DB_PASSWORD`.
- Opcional: `DB_SSLMODE`, por defecto `prefer`; admite los modos nativos de
  PostgreSQL. La aplicación de este ajuste no certifica TLS ni sus certificados.
- Host: dirección IP o nombre de host simple, sin separadores DSN; usuario:
  identificador PostgreSQL ASCII de hasta 63 caracteres. No se admiten sockets
  Unix o perfiles de conexión alternativos en este consumidor.
- Ninguna otra variable se admite en ese archivo; máximo 64 KiB. No debe
  versionarse ni compartirse. Las claves y credenciales se administran fuera del
  descriptor y de los argumentos del comando.

Además del layout del descriptor, deben existir `storage/app/private`,
`storage/app/public`, `storage/framework/cache/data`, `storage/framework/sessions`,
`storage/framework/views` y `storage/logs`. No se crean automáticamente aquí.

`RuntimeBootstrap` y `RuntimeEnvironmentLoader` son extensiones externas de
Apollo. Validan el archivo privado incluso con configuración cacheada, fijan
las rutas antes de leer la caché y comprueban su marcador de instalación y los
ajustes de clave, conexión, sesión y almacenamiento. Una caché de otra
instalación o con ajustes incompatibles se rechaza; no se corrige silenciosamente.
Cambiar la clave privada también invalida una caché generada con la anterior.
La rotación con claves anteriores no está implementada en este perfil.

Ahora se exige también el [vínculo persistente operador/base](database-binding.md)
en la conexión real de Laravel antes de cargar proveedores. Debe aprovisionarlo
una identidad administrativa separada; no hay adopción automática ni fallback a
una base sin vínculo. El proceso utiliza un rol limitado de aplicación, no el
propietario ni la cuenta que ejecutará migraciones.

Después de ese control publica también `OwnerPolicyRegistry`, la capacidad
interna para consultar el [ancla opcional del propietario](owner-policy-registry.md).
No consulta ni crea propietarios durante el arranque; ausencia del registro
deniega únicamente ese procedimiento, que todavía necesita autoridad OS y ejecutor.

`config:clear` elimina únicamente el archivo generado `cache/config.php`, sin
arrancar una caché obsoleta para borrarla. Repetirlo es seguro si ya no existe;
rechaza enlaces, directorios y archivos con múltiples enlaces. No elimina
storage, bases, secretos ni otras cachés. Después debe reconstruirse la
configuración con el perfil correcto.

El lanzador entrega mensajes constantes sin reenviar errores crudos de PHP,
Dotenv o conexión. El contexto enviado a PHP es metadata de proceso confiable,
no una credencial de autenticación ni un endpoint para el navegador.

## Verificación

```text
node --test --test-reporter=spec tests/platform/*.test.mjs
node scripts/verify-runtime-bootstrap.mjs
node scripts/verify-database-binding.mjs
node scripts/verify-core.mjs quality
node scripts/verify-core.mjs integrity
```

La integración requiere Docker Linux y PostgreSQL 16. Cada runner crea un clúster
propio con nombre único, puerto aleatorio solo en loopback y credenciales sintéticas;
nunca utiliza `localhost:5432` ni una base suministrada por el desarrollador.
Aureus consulta la base al descubrir sus módulos durante el arranque: una base
real desechable forma parte de la prueba, aunque aquí no se prueban reservas.
A/B utilizan bases y roles limitados separados dentro del clúster. El contenedor
y sus directorios temporales propios se retiran al finalizar.

Se comprueban arranques frescos/cacheados, perfiles local/staging sintéticos,
claves distintas, aislamiento del caché de archivos, rechazo de caché copiada o
alterada, cambio de clave con caché antigua, variables malformadas/desconocidas,
enlaces y ausencia de secretos en la salida. Se verifican también los hashes de
los archivos de configuración/caché del núcleo para detectar modificaciones.
La validación local de ADR-0023 conserva controles Node en Windows/Linux y la
integración PHP/PostgreSQL en Linux; los resultados se registran antes del push.

## Límites que siguen abiertos

Los directorios y cachés PHP deben estar protegidos por permisos/mounts confiables.
Las inspecciones no son atómicas frente a un atacante con permiso de reemplazar
rutas. Un archivo PHP malicioso puede ejecutar código al cargarse antes de la
validación de su marcador: este control detecta mezcla accidental, no convierte
cachés no confiables en código seguro. No se demuestra ACL/aislamiento de OS.

La identidad PostgreSQL administrativa se utiliza solo para aprovisionar
contenedores **desechables**, fuera del runtime PHP. El vínculo inmutable y sus
grants se prueban; esto no certifica los permisos de todos los módulos ni la
suite completa de lectura/inferencia/escritura, colas, sesiones HTTP o
backup/restore. Tampoco autentica una release por su SHA declarada.
APOLLO-021 conserva esos requisitos; APOLLO-024 conserva instalación,
migraciones, preview/staging operativos, promoción, fallo bloqueante y rollback.
No se elige hosting ni se modifica código de AureusERP.
