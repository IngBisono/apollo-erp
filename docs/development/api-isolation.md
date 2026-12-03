# Aislamiento de la API entre instalaciones

La regresión B1 de APOLLO-021 (#10) prueba el modelo de instalación dedicada
de la [estrategia de tenancy](../decisions/0003-tenancy-strategy.md). Ejecutarla
desde la raíz de un commit local limpio con Node, PHP con PDO PostgreSQL,
la composición Core preparada y Docker con la imagen `postgres:16`.
El lanzador verifica el commit antes de migrar y arrancar cada instalación.

```powershell
node tests/isolation/api.mjs
```

La suite usa dos descriptores, runtimes y servidores HTTP en loopback, cada
uno con un contenedor PostgreSQL, base, rol, contraseña, clave y nombre de
cookie propios. Siembra usuarios canónicos con perfiles, identificadores y
credenciales sintéticos. El fixture común en `tests/isolation/fixture.mjs`
expone el descriptor, la siembra, el arranque HTTP y de worker, el buzón
local, las consultas de control y el digest para futuras pruebas.

El catálogo de casos debe coincidir con el inventario Laravel de cada
instalación, el mismo que usa el control del contrato OpenAPI. Cada operación
tiene un control positivo local y un negativo en ambos sentidos. Los negativos
comparan el estado HTTP y el cuerpo con los de un identificador, credencial
o contexto inexistente. Cuando una respuesta pública genera un CSRF nuevo,
la comparación exige una sesión anónima y un token fresco. Las rutas que
aceptan identificadores prueban el acceso con una sesión válida del destino.
Para la solicitud de recuperación, la respuesta pública es 202 en ambos casos
y el digest comprueba que el intento no encola correo ni emite tokens.

Los digests cubren filas canónicas, membresías, auditoría, factores,
autorizaciones, desafíos persistidos, tokens, colas y sesiones autenticadas
en ambas bases. Se excluyen la caché de límites, los bloqueos de caché y las
sesiones anónimas que genera el middleware. Se omite el reloj de actividad de
sesiones autenticadas. La prueba reinicia el presupuesto de rate limit entre
casos independientes. Los controles SQL usan las credenciales reales del rol
runtime contra los puertos publicados de PostgreSQL que usan los runtimes.
Se exige que el servidor propio rechace una contraseña incorrecta y que el
servidor ajeno rechace las credenciales válidas en su instalación de origen.

El job Core ejecuta la suite en Linux con PostgreSQL de Docker. Puede
ejecutarse desde Windows con PHP nativo y Docker en modo de contenedores
Linux. El resultado cubre la API y la frontera PostgreSQL de este fixture.
La custodia de claves, el aislamiento de archivos por usuarios del sistema
operativo, la matriz completa de sesiones y tokens y el aislamiento entre
workers tienen sus propios criterios en APOLLO-021.
