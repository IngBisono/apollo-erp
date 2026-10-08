# Descriptor de despliegue dedicado — incremento APOLLO-021/APOLLO-024

PR #88 integra la validación de un descriptor y sus rutas existentes en modo lectura. Sigue la estrategia aceptada de despliegues/bases dedicados de ADR-0003. No activa un entorno ni completa M1. El [consumidor CLI de arranque dedicado](dedicated-runtime-bootstrap.md) desarrolla la integración con Laravel; sus límites y pruebas son independientes de este contrato.

## Contrato versión 1

`scripts/platform/deployment-descriptor.mjs` usa bibliotecas estándar de Node 22 y exporta:

- `validateDeploymentDescriptor(input)`: objeto nuevo e inmutable con los once campos exactos.
- `loadDeploymentDescriptor(absoluteFile)`: layout inmutable `{ descriptor, descriptorFile, environmentFile, storageRoot, cacheRoot }`.
- `assertDisjointRuntimeLayouts(firstLayout, secondLayout)`: valida ambos layouts actuales y rechaza raíces iguales, anidadas o con alias; devuelve `undefined` al aceptar.

No hay defaults de cwd/entorno, creación de rutas, escritura, conexión a base ni lectura del archivo de ambiente. La referencia de clave nunca se resuelve.

| Campo obligatorio | Validación |
| --- | --- |
| `schema_version` | número `1` |
| `operator_id` | regex de Identity `^[a-z0-9][a-z0-9-]{2,63}$` |
| `installation_id` | UUID canónico en minúsculas, formato 8-4-4-4-12 |
| `environment` | `local`, `preview` o `staging` |
| `release_sha` | 40 caracteres hexadecimales en minúsculas |
| `core_revision` | pin aprobado importado de `scripts/core/runtime.mjs` |
| `runtime_root` | ruta absoluta léxicamente canónica de hasta 1024 caracteres, externa al checkout y sin relación padre/hijo con él |
| `database_name` | identificador ASCII PostgreSQL de 1–63 caracteres: letra/underscore inicial; letras, números, underscore o dólar después |
| `trusted_origin` | origen HTTPS canónico; HTTP solamente `localhost`, `127.0.0.1` o `[::1]`; sin credenciales, path, query o fragmento |
| `cookie_name` | token de cookie ASCII de 1–64 caracteres |
| `key_reference` | `keyref:` seguido de 1–96 caracteres opacos alfanuméricos, punto, underscore, guion o slash; empieza con alfanumérico; sin segmentos vacíos, `.` o `..` |

Se rechazan objetos con prototipo personalizado/nulo, getters, símbolos, campos desconocidos, tipos incorrectos y caracteres de control. `APP_KEY`, claves `base64:...`, contraseñas y URLs de conexión no pertenecen al descriptor. `keyref:operator-a/app-v1` es una referencia sintáctica; no prueba que las claves de dos instalaciones sean distintas.

Los orígenes deben coincidir exactamente con `URL.origin`: no barra final, mayúsculas de host ni puerto por defecto explícito. El UUID valida representación, no su generación ni unicidad. El SHA valida formato, no disponibilidad o autenticidad de un release.

La validación preliminar resuelve la raíz existente o el ancestro existente más cercano si la ruta aún no existe, antes de comprobar su separación del checkout. Así también rechaza un alias hacia el código aunque termine en un directorio futuro. Esto no sustituye la validación completa del layout existente.

## Layout existente y lectura acotada

```text
<runtime_root>/
  deployment.json
  environment/
    .env.apollo
  storage/
  cache/
```

El descriptor debe ser exactamente `deployment.json` dentro de su propia raíz declarada. Todos los directorios indicados y `.env.apollo` deben existir; archivos regulares y directorios se comprueban sin seguir enlaces. Se inspeccionan también los componentes padres: symlinks, junctions y alias de realpath se rechazan. En Windows se comparan rutas sin distinguir mayúsculas; esta versión admite rutas locales de unidad y rechaza UNC, dispositivos, streams alternativos y nombres reservados. No recorre ni valida el contenido completo de storage/cache.

Windows también rechaza U+10FFFF antes de cualquier llamada de archivos por el fallo de conversión nativa descrito en [Node #65060](https://github.com/nodejs/node/issues/65060). La prueba crea ese carácter dentro de un proceso hijo, no en sus argumentos nativos, y comprueba rechazo constante sin abort ni salida privada. No se provoca el fallo deliberadamente contra el código anterior ni se actualiza el runtime por este incremento.

El descriptor se abre para lectura, se verifica con `fstat`, se lee hasta 16 KiB más un byte de control y se decodifica estrictamente como UTF-8/JSON. No se lee `.env.apollo`: únicamente se comprueba su tipo y ubicación. Los resultados y descriptor están congelados; todos sus campos son escalares. Las comprobaciones de pares vuelven a verificar las rutas, y permiten un mismo operador con preview y staging separados.

Los errores inmutables tienen nombre `DeploymentDescriptorError`, un código finito (`descriptor_invalid`, `descriptor_unreadable`, `layout_invalid`, `layout_overlap`) y mensaje constante. No incluyen valores, rutas, claves, stack ni causa nativa. El llamador debe registrar solamente código/mensaje y no adjuntar el input rechazado.

## Verificación sintética

```powershell
node --test tests/platform/deployment-descriptor.test.mjs
```

Los tests escriben solamente fixtures temporales propias y verifican el objetivo absoluto exacto de `mkdtemp` antes de borrarlo recursivamente. Un enlace negativo propio apunta al checkout para comprobar que se rechaza; no modifica su destino y elimina ese enlace exacto sin eliminación recursiva antes del cleanup. Cubren controles positivos, campos y tipos inválidos, inmutabilidad, errores constantes, límites UTF-8/JSON/tamaño, rutas ausentes/no regulares, no creación/escritura de rutas, alias de padres/directorios/archivos y solapamiento de pares. Windows utiliza junctions sin privilegio y prueba nombres de dispositivo, incluidos los dígitos en superíndice; POSIX utiliza symlinks. Un fallo al crear los enlaces hace fallar el test. La suite POSIX no acredita por sí sola la comparación de mayúsculas de Windows y viceversa.

CI ejecuta esta suite en Windows y Linux. El job protegido `planning-baseline` exige un resultado exitoso del job Windows mediante una comprobación explícita que se ejecuta aun si la dependencia falló o fue omitida; no se acepta un job requerido omitido como prueba de portabilidad. Se conservan los cuatro contextos de protección existentes.

## Requisitos M1 que siguen completos y pendientes

Validar rutas/configuración no establece aislamiento de OS, ACL o mounts, separación real de `APP_KEY`, credenciales PostgreSQL ni vínculo inmutable operador↔base. No evita una carrera si un proceso privilegiado cambia enlaces/rutas después de la comprobación; los directorios y descriptor deben ser administrados mediante permisos/mounts confiables, y el consumidor debe mantener ese límite durante su uso. `O_NOFOLLOW` refuerza el archivo final donde la plataforma lo soporta, sin convertir la inspección de padres en una operación atómica.

APOLLO-021 conserva sus pruebas de dos operadores para lectura/inferencia/escritura, archivos/credenciales/colas, backup/restore real y revisión de seguridad. APOLLO-024 conserva preview/staging, pipeline, promoción y rollback verificables. Ingress, despliegue, worker/config-cache separados, binding de DB, recuperación y producción requieren sus incrementos e integración; este descriptor no los certifica. No se modifica Aureus ni se selecciona infraestructura cloud.
